"""Smoke tests for the main loop: drive AlarmDaemon.poll with FakeHA and a
temp config, asserting state/timeline/notify fire, fire-once + silent clear,
pause semantics, and the API server responding on /state."""

import json
import logging
import urllib.request
from dataclasses import replace
from datetime import datetime, timedelta

from homealarm.__main__ import (
    DISCOVERY_INTERVAL, AlarmDaemon, _dispatch, _seed_default_config,
    adopt_sensors_at_startup,
)
from homealarm.api import serve
from homealarm.config import (
    Config, MultiPersonConfig, Room, Sensor, config_from_dict, load_config,
)
from homealarm.discovery import Area, Discovery
from homealarm.ha import FakeHA
from homealarm.notify import RecordingNotifier
from homealarm.store import Store

CONFIG_YAML = """
sensors:
  - entity: binary_sensor.fp2_bedroom
    count_people: true
  - entity: binary_sensor.fp2_bathroom

levels: [normal, urgent]

rules:
  - room: bedroom
    when: after 09:30
    level: urgent

multi_person:
  confirm: 5m
  back_to_single: 10m

notify:
  recipients:
    - { name: Alice, via: telegram }
"""

BEDROOM = "binary_sensor.fp2_bedroom"
BATHROOM = "binary_sensor.fp2_bathroom"

PAUSE_CONFIG_YAML = CONFIG_YAML.replace(
    "rules:\n  - room: bedroom\n    when: after 09:30\n    level: urgent\n",
    "rules:\n  - room: bedroom\n    when: after 09:30\n    level: urgent\n"
    "  - room: bedroom\n    when: longer than 1m\n    level: urgent\n"
    "    persistent: true\n",
)


class FailingNotifier:
    def __init__(self):
        self.failed = 0

    def send(self, text):
        self.failed += 1
        raise RuntimeError("sender down")


def _no_discovery(base, token):
    """Fake discover_fn for tests that need HA unreachable: discovery fails."""
    raise OSError("discovery unavailable in tests")


def _default_discovery(base, token):
    """Default fake discover_fn: HA returns the bedroom/bathroom/kitchen areas."""
    return Discovery(
        rooms={"bedroom": Area("bedroom", "Bedroom"),
               "bathroom": Area("bathroom", "Bathroom"),
               "kitchen": Area("kitchen", "Kitchen")},
        sensor_area={BEDROOM: "bedroom", BATHROOM: "bathroom",
                     "binary_sensor.fp2_kitchen": "kitchen"},
    )


def _make_env(tmp_path, config_yaml=CONFIG_YAML,
              discover_fn=_default_discovery):
    config_path = tmp_path / "config.yaml"
    config_path.write_text(config_yaml, encoding="utf-8")
    config = load_config(config_path)
    store = Store(tmp_path / "homealarm.db")
    ha = FakeHA()
    notifier = RecordingNotifier()
    server = serve("127.0.0.1", 0, "tok", store, config, None,
                   config_path=config_path)
    daemon = AlarmDaemon(config, ha, store, [notifier], api=server,
                         discover_fn=discover_fn)
    server.tracker = daemon.tracker
    return daemon, ha, store, notifier, server


def _make_config(**overrides) -> Config:
    """New-shape config (no declared rooms) for discovery tests."""
    return Config(
        sensors=[
            Sensor(entity_id=BEDROOM, multi_person=True),
            Sensor(entity_id=BATHROOM),
        ],
        levels=["normal", "urgent"],
        multiperson=MultiPersonConfig(
            confirm_minutes=5, single_confirm_minutes=10
        ),
        **overrides,
    )


def _make_daemon(tmp_path, discover_fn, config=None):
    config = config if config is not None else _make_config()
    store = Store(tmp_path / "homealarm.db")
    ha = FakeHA()
    server = serve("127.0.0.1", 0, "tok", store, config, None,
                   config_path=tmp_path / "config.yaml")
    daemon = AlarmDaemon(
        config, ha, store, [],
        now=lambda: datetime(2026, 12, 29, 9, 0),
        api=server, discover_fn=discover_fn,
    )
    server.tracker = daemon.tracker
    return daemon, ha, store, server


def _get_state(server):
    url = f"http://127.0.0.1:{server.server_address[1]}/state"
    with urllib.request.urlopen(url, timeout=5) as response:
        return json.loads(response.read().decode())


def test_smoke_loop_state_timeline_notify(tmp_path):
    daemon, ha, store, notifier, server = _make_env(tmp_path)

    # all sensors offline: the loop runs clean, nothing recorded
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    assert store.timeline("2026-12-29") == []
    assert store.alarms() == []
    body = _get_state(server)
    assert body["current_room"] is None
    assert body["multi_person"] is False and body["paused"] is False

    # bedroom occupied: enter event lands in the timeline, /state follows
    ha.set_state(BEDROOM, "on")
    daemon.poll(datetime(2026, 12, 29, 9, 10))
    events = store.timeline("2026-12-29")
    assert [(e.room, e.kind) for e in events] == [("bedroom", "enter")]
    body = _get_state(server)
    assert body["current_room"] == "bedroom"
    assert body["occupied_rooms"] == ["bedroom"]

    # rule trips after 09:30: one notification, one open alarm row
    daemon.poll(datetime(2026, 12, 29, 9, 35))
    assert len(notifier.sent) == 1
    assert "bedroom" in notifier.sent[0] and "09:30" in notifier.sent[0]
    alarms = store.alarms()
    assert len(alarms) == 1
    assert alarms[0].room == "bedroom" and alarms[0].cleared_ts is None
    assert len(_get_state(server)["alarms"]) == 1

    # still tripping: fire-once, no second notification
    daemon.poll(datetime(2026, 12, 29, 9, 40))
    assert len(notifier.sent) == 1

    # bedroom resolves into the bathroom: silent clear, room-change events
    ha.set_state(BEDROOM, "off")
    ha.set_state(BATHROOM, "on")
    daemon.poll(datetime(2026, 12, 29, 9, 45))
    assert len(notifier.sent) == 1
    alarms = store.alarms()
    assert len(alarms) == 1 and alarms[0].cleared_ts == \
        "2026-12-29T09:45:00"
    kinds = [(e.room, e.kind) for e in store.timeline("2026-12-29")]
    assert kinds == [("bedroom", "enter"), ("bedroom", "leave"),
                     ("bathroom", "enter")]
    body = _get_state(server)
    assert body["current_room"] == "bathroom"
    assert body["alarms"] == []


def test_pause_records_without_notifying_and_resume_does_not_renotify(tmp_path):
    daemon, ha, store, notifier, server = _make_env(tmp_path,
                                                    PAUSE_CONFIG_YAML)
    ha.set_state(BEDROOM, "on")
    ha.set_state(BATHROOM, "on")

    # multi-person confirms after 5m: persistent rule fires, non-persistent
    # trip recorded but not notified
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    daemon.poll(datetime(2026, 12, 29, 9, 5))
    assert daemon.detector.paused is True
    assert len(notifier.sent) == 1  # the persistent bedroom rule
    daemon.poll(datetime(2026, 12, 29, 9, 35))
    assert len(notifier.sent) == 1  # after-09:30 trip recorded, not sent
    alarms = {a.rule: a for a in store.alarms()}
    assert alarms["in_room_after"].paused is True
    assert alarms["in_room_after"].cleared_ts is None

    # back to single after 10m: paused tag clears, no re-notify on resume
    ha.set_state(BATHROOM, "off")
    daemon.poll(datetime(2026, 12, 29, 9, 40))
    daemon.poll(datetime(2026, 12, 29, 9, 50))
    assert daemon.detector.paused is False
    assert len(notifier.sent) == 1
    alarms = {a.rule: a for a in store.alarms()}
    assert alarms["in_room_after"].paused is False
    assert alarms["in_room_after"].cleared_ts is None


def test_write_back_follows_debounced_multi_person(tmp_path):
    daemon, ha, store, notifier, server = _make_env(tmp_path)
    ha.set_state(BEDROOM, "on")
    ha.set_state(BATHROOM, "on")

    # inside the 5m confirm window the snapshot shows two rooms occupied,
    # but the debounced value is still False: the HA entities must not flip
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    daemon.poll(datetime(2026, 12, 29, 9, 3))
    assert daemon.detector.paused is False
    assert ha.posted["binary_sensor.homealarm_multi_person"]["state"] == "off"
    assert ha.posted["sensor.homealarm"]["attributes"]["multi_person"] is False

    # after the confirm window the debounced value flips and the entities
    # follow, agreeing with /state
    daemon.poll(datetime(2026, 12, 29, 9, 5))
    assert daemon.detector.paused is True
    assert ha.posted["binary_sensor.homealarm_multi_person"]["state"] == "on"
    assert ha.posted["sensor.homealarm"]["attributes"]["multi_person"] is True
    body = _get_state(server)
    assert body["multi_person"] is True


def _post_config(server, body):
    url = f"http://127.0.0.1:{server.server_address[1]}/config"
    request = urllib.request.Request(
        url, data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json",
                 "Authorization": "Bearer tok"},
        method="POST",
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return response.status


def test_config_reload_after_post_config(tmp_path):
    daemon, ha, store, notifier, server = _make_env(tmp_path)
    status = _post_config(server, {
        "config_version": store.config_version(),
        "config": {
            "rooms": {"bedroom": {"name": "Bedroom"},
                      "bathroom": {"name": "Bathroom"},
                      "kitchen": {"name": "Kitchen"}},
            "sensors": [
                {"entity": BEDROOM, "room": "bedroom", "zones": [],
                 "count_people": True},
                {"entity": BATHROOM, "room": "bathroom", "zones": [],
                 "count_people": False},
                {"entity": "binary_sensor.fp2_kitchen", "room": "kitchen",
                 "zones": [], "count_people": False},
            ],
            "levels": ["normal", "urgent"],
            "rules": [{"room": "bedroom", "when": "after 09:30",
                       "level": "urgent", "enabled": True,
                       "persistent": False}],
            "multi_person": {"confirm": "5m", "back_to_single": "10m"},
            "notify": {"recipients": [{"name": "Alice", "via": "telegram"}]},
        },
    })
    assert status == 200

    # the loop adopts the swapped config: the new kitchen sensor is tracked
    ha.set_state("binary_sensor.fp2_kitchen", "on")
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    events = store.timeline("2026-12-29")
    assert [(e.room, e.kind) for e in events] == [("kitchen", "enter")]


def test_dispatch_log_and_continue():
    failing = FailingNotifier()
    working = RecordingNotifier()
    _dispatch([failing, working], "text")
    assert failing.failed == 1
    assert working.sent == ["text"]


def test_startup_discovery_populates_rooms_sensor_room_and_tracker(tmp_path):
    discovery = Discovery(
        rooms={"bedroom": Area("bedroom", "Bedroom"),
               "kitchen": Area("kitchen", "Kitchen")},
        sensor_area={BEDROOM: "bedroom"},
    )
    daemon, ha, store, server = _make_daemon(
        tmp_path, lambda base, token: discovery
    )

    assert daemon.rooms == {
        "bedroom": Room(id="bedroom", name="Bedroom"),
        "kitchen": Room(id="kitchen", name="Kitchen"),
    }
    assert daemon.sensor_room == {BEDROOM: "bedroom"}
    assert server.rooms == daemon.rooms
    assert server.sensor_room == daemon.sensor_room

    # the tracker occupies the discovered room, not the config's room
    ha.set_state(BEDROOM, "on")
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    snapshot = daemon.tracker.last_snapshot
    assert snapshot.occupied_rooms == {"bedroom"}
    assert snapshot.current_room == "bedroom"


def test_api_state_shares_daemon_tracker_at_construction(tmp_path):
    # Regression: the API must serve the daemon's live tracker. AlarmDaemon
    # shares its tracker with the API in __init__, so /state reflects the same
    # snapshot the daemon writes back to HA — with no manual server.tracker
    # wiring (the other helpers do that by hand and would mask the bug).
    config = _make_config()
    store = Store(tmp_path / "homealarm.db")
    ha = FakeHA()
    server = serve("127.0.0.1", 0, "tok", store, config, None,
                   config_path=tmp_path / "config.yaml")
    daemon = AlarmDaemon(
        config, ha, store, [],
        now=lambda: datetime(2026, 12, 29, 9, 0),
        api=server, discover_fn=_default_discovery,
    )
    assert server.tracker is daemon.tracker
    ha.set_state(BEDROOM, "on")
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    state = _get_state(server)
    assert state["current_room"] == "bedroom"
    assert state["occupied_rooms"] == ["bedroom"]


def test_discovery_that_raises_leaves_rooms_empty_and_polling_continues(tmp_path):
    daemon, ha, store, server = _make_daemon(tmp_path, _no_discovery)

    assert daemon.rooms == {}
    assert daemon.sensor_room == {}
    assert server.rooms == {}
    assert server.sensor_room == {}

    # the daemon does not crash and keeps polling; with no discovery the
    # tracker maps no sensor to a room, so nothing is occupied
    ha.set_state(BEDROOM, "on")
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    assert daemon.tracker.last_snapshot.occupied_rooms == set()


def test_failed_refresh_keeps_last_known_rooms(tmp_path):
    calls = {"n": 0}

    def flaky(base, token):
        calls["n"] += 1
        if calls["n"] == 1:
            return Discovery(
                rooms={"bedroom": Area("bedroom", "Bedroom")},
                sensor_area={},
            )
        raise OSError("ha down")

    daemon, ha, store, server = _make_daemon(tmp_path, flaky)
    daemon.poll(datetime(2026, 12, 29, 9, 0))
    first = dict(daemon.rooms)
    assert first == {"bedroom": Room(id="bedroom", name="Bedroom")}

    daemon._refresh_discovery()
    assert daemon.rooms == first
    assert daemon.sensor_room == {}
    assert server.rooms == first
    assert server.sensor_room == {}


def test_config_reload_re_resolves_against_new_ignore_rooms(tmp_path):
    discovery = Discovery(
        rooms={"bedroom": Area("bedroom", "Bedroom"),
               "kitchen": Area("kitchen", "Kitchen")},
        sensor_area={BEDROOM: "bedroom", BATHROOM: "kitchen"},
    )
    daemon, ha, store, server = _make_daemon(
        tmp_path, lambda base, token: discovery
    )
    assert set(daemon.rooms) == {"bedroom", "kitchen"}

    server.config = replace(daemon.config, ignore_rooms=["bedroom"])
    daemon.poll(datetime(2026, 12, 29, 9, 0))

    assert set(daemon.rooms) == {"kitchen"}
    assert daemon.sensor_room == {BATHROOM: "kitchen"}


def test_unassigned_sensor_logged_once(tmp_path, caplog):
    # Spec (ha-rooms design, "Unassigned sensors"): a configured sensor with
    # no area in HA is still polled but has no room, and is logged once.
    config = Config(
        sensors=[
            Sensor(entity_id=BEDROOM, multi_person=True),
            Sensor(entity_id="binary_sensor.fp2_loose"),
        ],
        levels=["normal", "urgent"],
        multiperson=MultiPersonConfig(
            confirm_minutes=5, single_confirm_minutes=10
        ),
    )
    store = Store(tmp_path / "homealarm.db")
    ha = FakeHA()
    with caplog.at_level(logging.INFO, logger="homealarm"):
        daemon = AlarmDaemon(config, ha, store, [],
                             discover_fn=_default_discovery)
        daemon._refresh_discovery()
        daemon._refresh_discovery()
    lines = [record.message for record in caplog.records
             if "binary_sensor.fp2_loose" in record.message]
    assert len(lines) == 1
    assert "no HA area" in lines[0]


def test_discovery_refreshes_every_discovery_interval(tmp_path):
    calls = []

    def counting(base, token):
        calls.append(True)
        return Discovery(
            rooms={"bedroom": Area("bedroom", "Bedroom")}, sensor_area={}
        )

    t0 = datetime(2026, 12, 29, 9, 0)
    clock = {"now": t0}
    store = Store(tmp_path / "homealarm.db")
    ha = FakeHA()
    daemon = AlarmDaemon(
        _make_config(), ha, store, [],
        now=lambda: clock["now"], discover_fn=counting,
    )
    assert len(calls) == 1  # startup discovery

    clock["now"] = t0 + timedelta(seconds=DISCOVERY_INTERVAL - 1)
    daemon.poll(clock["now"])
    assert len(calls) == 1  # not yet due

    clock["now"] = t0 + timedelta(seconds=DISCOVERY_INTERVAL)
    daemon.poll(clock["now"])
    assert len(calls) == 2  # refreshed at the interval


def test_seed_default_config_writes_valid_config(tmp_path):
    import yaml

    from homealarm.config import dump_config

    path = tmp_path / "homealarm.yaml"
    _seed_default_config(path)

    assert path.exists()
    config = load_config(path)
    assert config.levels == ["normal", "urgent"]
    assert config.sensors == []
    assert config.rules == []
    # the seeded file round-trips through dump_config exactly as the API
    # would rewrite it, so the first card edit does not churn the file
    assert dump_config(config) == yaml.safe_load(
        path.read_text(encoding="utf-8"))

def test_adopt_at_startup_writes_config_on_first_boot(tmp_path, monkeypatch):
    monkeypatch.setattr("homealarm.__main__.discover", lambda base, token: Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen"}))
    path = tmp_path / "homealarm.yaml"
    config = config_from_dict({"levels": ["normal"]})
    out = adopt_sensors_at_startup(path, config, "http://ha", "tok",
                                   first_boot=True)
    assert [s.entity_id for s in out.sensors] == ["binary_sensor.presencekitchen"]
    assert "binary_sensor.presencekitchen" in path.read_text(encoding="utf-8")


def test_adopt_at_startup_leaves_existing_config_alone(tmp_path, monkeypatch):
    monkeypatch.setattr("homealarm.__main__.discover",
                        lambda base, token: (_ for _ in ()).throw(AssertionError))
    path = tmp_path / "homealarm.yaml"
    config = config_from_dict({"levels": ["normal"],
                               "sensors": [{"entity": "binary_sensor.a_presence"}]})
    out = adopt_sensors_at_startup(path, config, "http://ha", "tok")
    assert out is config and not path.exists()


def test_adopt_at_startup_never_rewrites_an_existing_config(tmp_path,
                                                            monkeypatch):
    """An app update must not change the config of an existing install.

    A pre-existing config without sensors (the update scenario) must stay
    byte-identical across startup: adoption may happen in memory so the
    dashboard still works, but the file is only ever written on a true
    first boot, which the caller signals with first_boot=True.
    """
    monkeypatch.setattr("homealarm.__main__.discover", lambda base, token: Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen"}))
    path = tmp_path / "homealarm.yaml"
    original = ("# my install, do not touch\n"
                "levels: [normal, urgent]\n\n"
                "sensors: []\n")
    path.write_text(original, encoding="utf-8")
    config = load_config(path)
    out = adopt_sensors_at_startup(path, config, "http://ha", "tok")
    # the dashboard still works: adoption happened in memory
    assert [s.entity_id for s in out.sensors] == ["binary_sensor.presencekitchen"]
    # but the file on disk is untouched
    assert path.read_text(encoding="utf-8") == original
