"""Resilience tests: the daemon against an HA that dies, breaks, and comes
back — the bug class from the HA add-on logs (repeated "poll failed"
tracebacks every poll interval, stale dashboard state, discovery failures
while HA is restarting).

Each test drives the real AlarmDaemon (poll or the run() loop itself) through
a FlakyHA that can be toggled up/down/broken/malformed, and asserts the
daemon degrades gracefully and recovers:

  * last known state survives the outage (tracker, store, /state, HA entities)
  * fire-once holds across the outage: no duplicate notification, no lost alarm
  * every failed cycle logs exactly one "poll failed" record — not silently
    swallowed, not a traceback storm per sensor
  * a write-back failure mid-cycle keeps the rest of the cycle's work
  * discovery failures keep the last known rooms and never stop polling

Run: python -m pytest tests/test_resilience.py -v
"""

import logging
from datetime import datetime

import pytest

from harness import (
    BEDROOM, BATHROOM, FlakyHA, ResilienceEnv, StopLoop, guarded_poll,
    get_state, make_env, poll_cycles, start_loop, wait_until,
)
from homealarm.discovery import Area, Discovery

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


def _occupied_bathrooms(env: ResilienceEnv):
    env.ha.set_state(BEDROOM, "on")
    env.ha.set_state(BATHROOM, "on")


# --- the outage itself -----------------------------------------------------

def test_ha_outage_keeps_last_known_state_and_no_duplicate_notify(tmp_path):
    """The log scenario: HA refuses connections for a while. The daemon must
    keep the last known state everywhere, keep the open alarm, and not
    re-notify while the trip keeps tripping."""
    env = make_env(tmp_path, CONFIG_YAML)
    env.ha.set_state(BEDROOM, "on")
    guarded_poll(env.daemon, env.clock())                      # 09:00 enter
    env.clock.advance(minutes=35)
    guarded_poll(env.daemon, env.clock())                      # 09:35 trip
    assert len(env.notifier.sent) == 1
    assert len(env.store.alarms()) == 1
    assert get_state(env.server)["current_room"] == "bedroom"

    env.ha.down()
    results = poll_cycles(env, 3)                              # 09:40-09:55
    assert results == [False, False, False]

    # nothing moved during the outage
    kinds = [(e.room, e.kind) for e in env.store.timeline("2026-12-29")]
    assert kinds == [("bedroom", "enter")]
    alarms = env.store.alarms()
    assert len(alarms) == 1 and alarms[0].cleared_ts is None
    assert len(env.notifier.sent) == 1
    body = get_state(env.server)
    assert body["current_room"] == "bedroom"
    assert body["alarms"] and body["alarms"][0]["room"] == "bedroom"

    # HA comes back: the still-tripping alarm is not re-notified, and the
    # next cycle writes back fresh state
    env.ha.up()
    env.clock.advance(minutes=5)
    guarded_poll(env.daemon, env.clock())
    assert len(env.notifier.sent) == 1
    assert env.ha.posted["sensor.homealarm"]["attributes"]["current_room"] \
        == "bedroom"


def test_ha_outage_logs_one_failure_per_cycle(tmp_path, caplog):
    """Every failed cycle must log exactly one "poll failed" record on the
    homealarm logger — not silently swallowed, and not a traceback per
    sensor/entity. This is what made the add-on log unreadable."""
    env = make_env(tmp_path, CONFIG_YAML)
    env.ha.down()
    with caplog.at_level(logging.ERROR, logger="homealarm"):
        poll_cycles(env, 3)
    failures = [r for r in caplog.records if "poll failed" in r.message]
    assert len(failures) == 3
    assert all(r.exc_info is not None for r in failures)

    env.ha.up()
    with caplog.at_level(logging.ERROR, logger="homealarm"):
        poll_cycles(env, 1)
    assert len([r for r in caplog.records if "poll failed" in r.message]) == 3


def test_run_loop_survives_outage_and_recovers(tmp_path):
    """The real run() loop, not just poll(): HA dies mid-loop, the loop keeps
    ticking, and after recovery the daemon writes back fresh state without
    re-notifying the already-open alarm."""
    env = make_env(tmp_path, CONFIG_YAML)
    env.ha.set_state(BEDROOM, "on")
    thread, errors = start_loop(env.daemon)
    try:
        wait_until(lambda: env.ha.get_states_calls >= 3)
        env.clock.advance(minutes=35)          # trip fires on a later cycle
        wait_until(lambda: len(env.notifier.sent) == 1)

        env.ha.down()
        wait_until(lambda: env.ha.get_states_calls >= 6)   # several failed polls
        env.ha.up()
        wait_until(lambda: env.ha.get_states_calls >= 8)   # loop still ticking

        env.ha.stop_after_get_states = env.ha.get_states_calls + 1
    finally:
        thread.join(timeout=5)
    assert not thread.is_alive()
    # the only thing that escaped run() is the intentional stop signal
    assert len(errors) == 1 and isinstance(errors[0], StopLoop)

    assert len(env.notifier.sent) == 1         # fire-once across the outage
    body = get_state(env.server)
    assert body["current_room"] == "bedroom"
    assert env.ha.posted["sensor.homealarm"]["attributes"]["current_room"] \
        == "bedroom"


# --- degraded HA responses --------------------------------------------------

@pytest.mark.parametrize("mode", ["down", "broken", "malformed"])
def test_degraded_ha_modes_all_keep_state_and_recover(tmp_path, mode):
    """Connection refused, HTTP 500 and a malformed body must all degrade the
    same way: the cycle fails, the last known state survives, and the next
    good cycle restores everything."""
    env = make_env(tmp_path, CONFIG_YAML)
    env.ha.set_state(BEDROOM, "on")
    guarded_poll(env.daemon, env.clock())
    assert get_state(env.server)["current_room"] == "bedroom"

    env.ha.mode = mode
    assert guarded_poll(env.daemon, env.clock()) is False
    assert get_state(env.server)["current_room"] == "bedroom"

    env.ha.up()
    assert guarded_poll(env.daemon, env.clock()) is True
    assert get_state(env.server)["current_room"] == "bedroom"
    assert env.ha.posted["sensor.homealarm"]["attributes"]["current_room"] \
        == "bedroom"


def test_write_back_failure_mid_cycle_keeps_the_rest_and_retries(tmp_path):
    """HA restarts between the state read and the write-back: the cycle's
    tracker/store work must survive, and the next cycle posts again."""
    env = make_env(tmp_path, CONFIG_YAML)
    env.ha.set_state(BEDROOM, "on")
    env.ha.fail_write_back_next = True
    assert guarded_poll(env.daemon, env.clock()) is False

    # the read side still landed: timeline event and /state updated
    kinds = [(e.room, e.kind) for e in env.store.timeline("2026-12-29")]
    assert kinds == [("bedroom", "enter")]
    assert get_state(env.server)["current_room"] == "bedroom"
    assert env.ha.posted == {}

    # the next cycle retries the write-back successfully
    assert guarded_poll(env.daemon, env.clock()) is True
    assert env.ha.posted["sensor.homealarm"]["attributes"]["current_room"] \
        == "bedroom"


def test_write_back_failure_does_not_skip_the_api_push(tmp_path):
    """Regression: poll() pushed multi_person/paused to the API *after*
    write_back, so a write-back failure left /state stale even though the
    detector had already moved. The API push must happen regardless."""
    env = make_env(tmp_path, CONFIG_YAML)
    _occupied_bathrooms(env)
    guarded_poll(env.daemon, env.clock())       # 09:00 overlap starts
    env.clock.advance(minutes=5)                # past the confirm window
    env.ha.fail_write_back_next = True
    assert guarded_poll(env.daemon, env.clock()) is False

    body = get_state(env.server)
    assert body["multi_person"] is True
    assert body["paused"] is True


# --- discovery failures ------------------------------------------------------

def test_discovery_failure_during_loop_keeps_rooms_and_polls(tmp_path):
    """A failed discovery refresh keeps the last known rooms and never stops
    polling — the dashboard must not blank out while HA restarts."""
    calls = {"n": 0}

    def flaky(base, token):
        calls["n"] += 1
        if calls["n"] == 1:
            return Discovery(
                rooms={"bedroom": Area("bedroom", "Bedroom")},
                sensor_area={BEDROOM: "bedroom"},
            )
        raise OSError("ha down")

    env = make_env(tmp_path, CONFIG_YAML, discover_fn=flaky)
    assert set(env.daemon.rooms) == {"bedroom"}

    env.ha.set_state(BEDROOM, "on")
    guarded_poll(env.daemon, env.clock())
    env.clock.advance(minutes=301)             # past DISCOVERY_INTERVAL
    assert guarded_poll(env.daemon, env.clock()) is True

    assert set(env.daemon.rooms) == {"bedroom"}          # kept, not blanked
    assert set(env.server.rooms) == {"bedroom"}
    assert env.daemon.tracker.last_snapshot.occupied_rooms == {"bedroom"}


def test_startup_discovery_failure_then_recovery_populates_rooms(tmp_path):
    """HA is down when the daemon starts: rooms stay empty and polling
    continues; once discovery succeeds the rooms, sensor map and tracker
    rebind take effect."""
    calls = {"n": 0}

    def late_discovery(base, token):
        calls["n"] += 1
        if calls["n"] == 1:
            raise OSError("ha down at startup")
        return Discovery(
            rooms={"bedroom": Area("bedroom", "Bedroom")},
            sensor_area={BEDROOM: "bedroom"},
        )

    env = make_env(tmp_path, CONFIG_YAML, discover_fn=late_discovery)
    assert env.daemon.rooms == {}
    assert env.daemon.sensor_room == {}

    env.ha.set_state(BEDROOM, "on")
    guarded_poll(env.daemon, env.clock())       # still no rooms: nothing moves
    assert env.daemon.tracker.last_snapshot.occupied_rooms == set()

    env.clock.advance(minutes=301)              # discovery retry is due
    assert guarded_poll(env.daemon, env.clock()) is True
    assert set(env.daemon.rooms) == {"bedroom"}
    assert env.daemon.sensor_room == {BEDROOM: "bedroom"}
    assert env.daemon.tracker.last_snapshot.occupied_rooms == {"bedroom"}