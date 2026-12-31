"""HTTP API tests: read endpoints, rule edit, config edit, auth."""

import json
import urllib.error
import urllib.request
from datetime import datetime
from types import SimpleNamespace

import pytest
import yaml

from homealarm.api import serve
from homealarm.config import Room, load_config
from homealarm.discovery import Area, Discovery, resolve_rooms
from homealarm.state import PresenceTracker
from homealarm.store import Store

CONFIG_YAML = """
sensors:
  - entity: binary_sensor.fp2_bedroom
    zones: [bed]
    count_people: true
  - entity: binary_sensor.fp2_bathroom
  - entity: binary_sensor.fp300_living
    count_people: true

levels: [normal, urgent, attention]

rules:
  - room: bedroom
    when: after 09:30
    level: urgent
  - room: bathroom
    when: longer than 60m
    level: urgent
  - room: living
    when: still for longer than 120m
    level: urgent
    persistent: true

multi_person:
  confirm: 5m
  back_to_single: 10m

notify:
  recipients:
    - { name: Alice, via: telegram }
"""


@pytest.fixture
def env(tmp_path):
    config_path = tmp_path / "config.yaml"
    config_path.write_text(CONFIG_YAML, encoding="utf-8")
    config = load_config(config_path)
    store = Store(tmp_path / "homealarm.db")
    sensor_room = {
        "binary_sensor.fp2_bedroom": "bedroom",
        "binary_sensor.fp2_bathroom": "bathroom",
        "binary_sensor.fp300_living": "living",
    }
    tracker = PresenceTracker(config, sensor_room)
    card_dir = tmp_path / "card"
    card_dir.mkdir()
    (card_dir / "homealarm-card.js").write_text("// card\n", encoding="utf-8")
    server = serve(
        "127.0.0.1", 0, "tok", store, config, tracker,
        config_path=config_path, card_dir=card_dir,
    )
    # the daemon overwrites api.rooms on each discovery refresh; simulate
    # one refresh with the rooms HA discovery would return
    server.rooms = {
        "bedroom": Room("bedroom", "Bedroom"),
        "bathroom": Room("bathroom", "Bathroom"),
        "living": Room("living", "Living room"),
    }
    server.sensor_room = dict(sensor_room)
    yield SimpleNamespace(
        server=server,
        store=store,
        config=config,
        tracker=tracker,
        config_path=config_path,
        card_dir=card_dir,
        base=f"http://127.0.0.1:{server.server_address[1]}",
    )
    server.shutdown()
    server.server_close()


def _request(base, path, method="GET", body=None, token=None):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"}
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    request = urllib.request.Request(
        base + path, data=data, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as error:
        return error.code, json.loads(error.read().decode())


def test_get_state_shape(env):
    env.tracker.update(
        {
            "binary_sensor.fp2_bedroom": True,
            "binary_sensor.fp2_bathroom": False,
            "binary_sensor.fp300_living": False,
        },
        datetime(2026, 12, 29, 9, 0),
    )
    env.store.add_alarm("2026-12-29T09:30:00", "bedroom", "in_room_after",
                        "urgent")
    env.store.set_alarm_paused(1, True)
    env.server.multi_person = True
    env.server.paused = True

    status, body = _request(env.base, "/state")

    assert status == 200
    assert body["current_room"] == "bedroom"
    assert body["since"] == "2026-12-29T09:00:00"
    assert body["room_last_seen"] == {}
    assert body["occupied_rooms"] == ["bedroom"]
    assert body["target_counts"] == {
        "binary_sensor.fp2_bedroom": 1,
        "binary_sensor.fp300_living": 0,
    }
    assert body["multi_person"] is True
    assert body["paused"] is True
    assert body["alarms"] == [
        {
            "id": 1,
            "ts": "2026-12-29T09:30:00",
            "room": "bedroom",
            "rule": "in_room_after",
            "level": "urgent",
            "paused": True,
            "cleared_ts": None,
        }
    ]
    assert body["config_version"] == 1

def test_post_rule_stale_version_rejected(env):
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "bathroom", "rule": 0, "fields": {"minutes": 90},
              "config_version": 99},
    )

    assert status == 409
    assert body == {"error": "stale config_version", "current": 1}
    # the rule was not touched
    assert env.config.rules[1].minutes == 60


def test_post_rule_applies_fields_and_persists(env):
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "bathroom", "rule": 0,
              "fields": {"minutes": 90, "severity": "attention"},
              "config_version": 1},
    )

    assert status == 200
    assert body == {"config_version": 2}
    assert env.config.rules[1].minutes == 90
    assert env.config.rules[1].severity == "attention"
    assert env.store.config_version() == 2
    saved = env.config_path.read_text(encoding="utf-8")
    assert "longer than 90m" in saved
    assert "level: attention" in saved


def test_post_rule_unknown_room_rejected(env):
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "attic", "rule": 0, "fields": {"minutes": 5},
              "config_version": 1},
    )

    assert status == 400
    assert "attic" in body["error"]


def test_post_rule_room_not_in_discovered_rooms_rejected(env):
    # a room the config knows but HA discovery did not return is rejected
    env.server.rooms = {}
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "bathroom", "rule": 0, "fields": {"minutes": 5},
              "config_version": 1},
    )

    assert status == 400
    assert "bathroom" in body["error"]


def test_post_rule_unknown_field_rejected(env):
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "bathroom", "rule": 0, "fields": {"colour": "red"},
              "config_version": 1},
    )

    assert status == 400
    assert "colour" in body["error"]


def test_get_config_shape(env):
    status, body = _request(env.base, "/config")

    assert status == 200
    assert body["config_version"] == 1
    config = body["config"]
    assert config["rooms"] == {
        "bedroom": {"name": "Bedroom"},
        "bathroom": {"name": "Bathroom"},
        "living": {"name": "Living room"},
    }
    assert config["sensors"][0] == {
        "entity": "binary_sensor.fp2_bedroom",
        "zones": ["bed"],
        "count_people": True,
        # the card reads sensor->room from this field; discovery re-attaches it
        "room": "bedroom",
    }
    assert [rule["when"] for rule in config["rules"]] == [
        "after 09:30", "longer than 60m", "still for longer than 120m",
    ]
    assert config["multi_person"] == {
        "confirm": "5m", "back_to_single": "10m",
    }
    assert config["notify"] == {"recipients": [{"name": "Alice",
                                                 "via": "telegram"}]}
    # discovery data rides along; the fixture simulated one refresh
    assert config["sensor_room"] == {
        "binary_sensor.fp2_bedroom": "bedroom",
        "binary_sensor.fp2_bathroom": "bathroom",
        "binary_sensor.fp300_living": "living",
    }


def test_post_config_stale_version_rejected(env):
    status, body = _request(
        env.base, "/config", method="POST", token="tok",
        body={"config_version": 7, "config": {}},
    )

    assert status == 409
    assert body == {"error": "stale config_version", "current": 1}


def test_post_config_invalid_rejected(env):
    status, body = _request(
        env.base, "/config", method="POST", token="tok",
        body={"config_version": 1, "config": {
            "rooms": {"bedroom": {"name": "Bedroom"}},
            "sensors": [],
            "levels": ["urgent"],
            "rules": [{"room": "bedroom", "when": "after 09:30",
                       "level": "urgent"}],
            "multi_person": {"confirm": "5m", "back_to_single": "10m"},
        }},
    )
    assert status == 200

    status, body = _request(
        env.base, "/config", method="POST", token="tok",
        body={"config_version": 2, "config": {
            "rooms": {"bedroom": {"name": "Bedroom"}},
            "sensors": [],
            "levels": ["urgent"],
            "rules": [{"room": "bedroom", "when": "after 09:30",
                       "level": "critical"}],
            "multi_person": {"confirm": "5m", "back_to_single": "10m"},
        }},
    )

    assert status == 400
    assert "critical" in body["error"]


def test_post_config_replaces_and_persists(env):
    new_config = {
        "rooms": {"kitchen": {"name": "Kitchen"}},
        "sensors": [{"entity": "binary_sensor.fp2_kitchen",
                     "room": "kitchen"}],
        "levels": ["urgent"],
        "rules": [{"room": "kitchen", "when": "longer than 30m",
                   "level": "urgent"}],
        "multi_person": {"confirm": "5m", "back_to_single": "10m"},
        "notify": {"recipients": []},
    }
    status, body = _request(
        env.base, "/config", method="POST", token="tok",
        body={"config_version": 1, "config": new_config},
    )

    assert status == 200
    assert body == {"config_version": 2}
    assert env.server.config.sensors[0].entity_id == "binary_sensor.fp2_kitchen"
    saved = env.config_path.read_text(encoding="utf-8")
    assert "kitchen" in saved
    # rooms are discovered, never persisted
    assert "rooms" not in yaml.safe_load(saved)
    status, body = _request(env.base, "/config")
    # GET /config serves the discovered rooms, not the posted ones
    assert body["config"]["rooms"] == {
        "bedroom": {"name": "Bedroom"},
        "bathroom": {"name": "Bathroom"},
        "living": {"name": "Living room"},
    }


def test_post_config_round_trips_ignore_rooms_and_drops_rooms(env):
    status, body = _request(
        env.base, "/config", method="POST", token="tok",
        body={"config_version": 1, "config": {
            "rooms": {"bedroom": {"name": "Bedroom"}},
            "sensors": [],
            "levels": ["urgent"],
            "rules": [],
            "multi_person": {"confirm": "5m", "back_to_single": "10m"},
            "ignore_rooms": ["guest"],
        }},
    )

    assert status == 200
    saved = yaml.safe_load(env.config_path.read_text(encoding="utf-8"))
    assert saved["ignore_rooms"] == ["guest"]
    assert "rooms" not in saved
    status, body = _request(env.base, "/config")
    assert body["config"]["ignore_rooms"] == ["guest"]


def test_post_config_unignore_reincludes_room_immediately(env):
    # Un-ignoring a room must show it back on the very next GET /config, not
    # only after the next poll's discovery refresh: the daemon re-resolves
    # rooms the instant POST /config swaps the config (on_config_swap).
    server = env.server
    discovery = Discovery(
        rooms={
            "bedroom": Area("bedroom", "Bedroom"),
            "bathroom": Area("bathroom", "Bathroom"),
        },
        sensor_area={
            "binary_sensor.fp2_bedroom": "bedroom",
            "binary_sensor.fp2_bathroom": "bathroom",
        },
    )

    def swap(config):
        server.config = config
        rooms, sensor_room = resolve_rooms(config, discovery)
        server.rooms = rooms
        server.sensor_room = sensor_room

    server.on_config_swap = swap

    status, body = _request(env.base, "/config", token="tok")
    cfg = body["config"]
    cfg["ignore_rooms"] = ["bedroom"]
    status, body = _request(env.base, "/config", method="POST", token="tok",
                            body={"config": cfg,
                                  "config_version": body["config_version"]})
    assert status == 200
    status, body = _request(env.base, "/config", token="tok")
    assert "bedroom" not in body["config"]["rooms"]

    status, body = _request(env.base, "/config", token="tok")
    cfg = body["config"]
    cfg["ignore_rooms"] = []
    status, body = _request(env.base, "/config", method="POST", token="tok",
                            body={"config": cfg,
                                  "config_version": body["config_version"]})
    assert status == 200
    status, body = _request(env.base, "/config", token="tok")
    assert "bedroom" in body["config"]["rooms"]


def test_get_config_includes_discovered_rooms(env):
    env.server.rooms = {"bedroom": Room("bedroom", "Bedroom")}
    status, body = _request(env.base, "/config")

    assert status == 200
    assert body["config"]["rooms"] == {"bedroom": {"name": "Bedroom"}}


def test_get_config_includes_sensor_room_map(env):
    env.server.sensor_room = {"binary_sensor.fp2_bedroom": "bedroom"}
    status, body = _request(env.base, "/config")

    assert status == 200
    assert body["config"]["sensor_room"] == {
        "binary_sensor.fp2_bedroom": "bedroom",
    }
    # sensors absent from the discovery map carry room: None, so the card
    # renders them as room-less rather than crashing
    assert body["config"]["sensors"][0]["room"] == "bedroom"
    assert body["config"]["sensors"][1]["room"] is None


def test_get_sensors_without_ha_lists_configured(env):
    status, body = _request(env.base, "/sensors")

    assert status == 200
    assert body == {"entities": [
        "binary_sensor.fp2_bedroom",
        "binary_sensor.fp2_bathroom",
        "binary_sensor.fp300_living",
    ]}


def test_get_sensors_with_ha_client(env):
    from homealarm.ha import FakeHA

    ha = FakeHA()
    ha.set_state("binary_sensor.fp2_hall", "on")
    ha.set_state("sensor.weather", "sunny")
    env.server.ha = ha

    status, body = _request(env.base, "/sensors")

    assert status == 200
    assert body == {"entities": ["binary_sensor.fp2_hall",
                                 "sensor.weather"]}


def test_post_without_token_rejected(env):
    status, body = _request(
        env.base, "/rules", method="POST",
        body={"room": "bathroom", "rule": 0, "fields": {"minutes": 90},
              "config_version": 1},
    )

    assert status == 401
    assert body == {"error": "unauthorized"}

    status, body = _request(
        env.base, "/rules", method="POST", token="wrong",
        body={"room": "bathroom", "rule": 0, "fields": {"minutes": 90},
              "config_version": 1},
    )

    assert status == 401


def test_timeline_interleaves_alarms(env):
    env.store.add_event("2026-12-29T09:00:00", "bedroom", "bed", "enter")
    env.store.add_event("2026-12-29T09:05:00", "hall", None, "exit")
    env.store.add_event("2026-12-28T23:00:00", "kitchen", None, "enter")
    env.store.add_alarm("2026-12-29T09:03:00", "bedroom", "in_room_after",
                        "urgent")
    env.store.add_alarm("2026-12-28T22:00:00", "hall", "dwell_gt", "normal")

    status, body = _request(env.base, "/timeline?day=2026-12-29")

    assert status == 200
    assert body["day"] == "2026-12-29"
    assert body["events"] == [
        {"ts": "2026-12-29T09:00:00", "room": "bedroom", "zone": "bed",
         "kind": "enter"},
        {"ts": "2026-12-29T09:03:00", "room": "bedroom",
         "rule": "in_room_after", "level": "urgent", "paused": False,
         "cleared_ts": None, "kind": "alarm"},
        {"ts": "2026-12-29T09:05:00", "room": "hall", "zone": None,
         "kind": "exit"},
    ]


def test_post_rule_invalid_time_rejected(env):
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "bedroom", "rule": 0,
              "fields": {"condition": "in_room_after", "time": "99:99"},
              "config_version": 1},
    )

    assert status == 400
    assert "time" in body["error"]
    # the rule and the persisted config are untouched
    assert env.config.rules[0].time == "09:30"
    assert env.store.config_version() == 1
    assert "after 09:30" in env.config_path.read_text(encoding="utf-8")


def test_post_rule_non_string_time_rejected(env):
    status, body = _request(
        env.base, "/rules", method="POST", token="tok",
        body={"room": "bedroom", "rule": 0,
              "fields": {"condition": "in_room_after", "time": 5},
              "config_version": 1},
    )

    assert status == 400
    assert "time" in body["error"]


def test_card_route_serves_js_with_cors(env):
    request = urllib.request.Request(env.base + "/card/homealarm-card.js")
    with urllib.request.urlopen(request, timeout=5) as response:
        assert response.status == 200
        assert response.headers["Content-Type"] == "application/javascript"
        assert response.headers["Access-Control-Allow-Origin"] == "*"
        assert response.read() == (
            env.card_dir / "homealarm-card.js").read_bytes()


def test_card_route_unknown_file_404(env):
    status, body = _request(env.base, "/card/nope.js")
    assert status == 404


def test_card_route_blocks_path_traversal(env):
    # ".." is collapsed by basename, so this cannot escape the card dir
    status, body = _request(env.base, "/card/../config.yaml")
    assert status == 404


def test_card_options_preflight(env):
    request = urllib.request.Request(env.base + "/config", method="OPTIONS")
    with urllib.request.urlopen(request, timeout=5) as response:
        assert response.status == 204
        assert response.headers["Access-Control-Allow-Origin"] == "*"
        assert "POST" in response.headers["Access-Control-Allow-Methods"]
        assert "Authorization" in response.headers[
            "Access-Control-Allow-Headers"]


def test_index_route_serves_full_dashboard(env):
    with urllib.request.urlopen(env.base + "/", timeout=5) as response:
        assert response.status == 200
        assert response.headers["Content-Type"].startswith("text/html")
        html = response.read().decode("utf-8")
    assert "Home Alarm" in html
    # the full dashboard: both cards, loaded from the daemon's /card/ files
    assert "<homealarm-card>" in html
    assert "<homealarm-config>" in html
    assert './card/homealarm-card.js"' in html
    assert './card/config-editor.js"' in html
    # the API token is injected so the cards can write
    assert "__API_TOKEN__" not in html


def test_index_page_has_tabs_panes_and_dark_theme(env):
    with urllib.request.urlopen(env.base + "/", timeout=5) as response:
        html = response.read().decode()
    assert 'data-tab="dashboard"' in html and 'data-tab="settings"' in html
    assert '<homealarm-card>' in html and '<homealarm-config>' in html
    assert 'id="pane-dashboard"' in html and 'id="pane-settings"' in html
    assert "prefers-color-scheme: dark" in html
    # the dark block must come after the base body rule or it loses the
    # specificity race and dark mode never applies
    assert html.index("prefers-color-scheme: dark") > html.index("background: #fafafa")
    # without an explicit color-scheme the UA keeps form controls and
    # buttons on the light palette (white fields, black text) in dark mode
    assert "color-scheme: light dark" in html


# --- UI directory serving tests (Task 1: Daemon UI support) ---

@pytest.fixture
def ui_env(tmp_path):
    """Fixture that provides a daemon with UI dir enabled."""
    ui_dir = tmp_path / "ui" / "dist"
    ui_dir.mkdir(parents=True)
    (ui_dir / "index.html").write_text(
        '<!doctype html><html><head><title>React App</title></head><body>'
        '__API_TOKEN__ placeholder here</body></html>',
        encoding="utf-8"
    )
    (ui_dir / "assets").mkdir()
    (ui_dir / "assets" / "app.js").write_text("console.log('app');", encoding="utf-8")
    (ui_dir / "assets" / "style.css").write_text("body {}", encoding="utf-8")

    config_path = tmp_path / "config.yaml"
    config_path.write_text(CONFIG_YAML, encoding="utf-8")
    config = load_config(config_path)
    store = Store(tmp_path / "homealarm.db")
    sensor_room = {
        "binary_sensor.fp2_bedroom": "bedroom",
        "binary_sensor.fp2_bathroom": "bathroom",
        "binary_sensor.fp300_living": "living",
    }
    tracker = PresenceTracker(config, sensor_room)
    card_dir = tmp_path / "card"
    card_dir.mkdir()
    (card_dir / "homealarm-card.js").write_text("// card\n", encoding="utf-8")
    server = serve(
        "127.0.0.1", 0, "tok", store, config, tracker,
        config_path=config_path, card_dir=card_dir, ui_dir=ui_dir,
    )
    server.rooms = {
        "bedroom": Room("bedroom", "Bedroom"),
        "bathroom": Room("bathroom", "Bathroom"),
        "living": Room("living", "Living room"),
    }
    server.sensor_room = dict(sensor_room)
    yield SimpleNamespace(
        server=server,
        store=store,
        config=config,
        tracker=tracker,
        config_path=config_path,
        card_dir=card_dir,
        ui_dir=ui_dir,
        base=f"http://127.0.0.1:{server.server_address[1]}",
    )
    server.shutdown()
    server.server_close()


def test_ui_index_serves_ui_html_with_token_substituted(ui_env):
    """When ui_dir is set and index.html exists, GET / serves it with token substituted."""
    with urllib.request.urlopen(ui_env.base + "/", timeout=5) as response:
        assert response.status == 200
        html = response.read().decode("utf-8")
    assert "__API_TOKEN__" not in html
    assert "React App" in html


def test_ui_classic_serves_legacy_html(ui_env):
    """The /classic route serves the legacy INDEX_HTML."""
    with urllib.request.urlopen(ui_env.base + "/classic", timeout=5) as response:
        assert response.status == 200
        html = response.read().decode("utf-8")
    # legacy page has the old dashboard structure
    assert "Home Alarm" in html
    assert "<homealarm-card>" in html


def test_ui_static_asset_served_with_content_type(ui_env):
    """Static assets under ui_dir are served with correct Content-Type."""
    with urllib.request.urlopen(ui_env.base + "/assets/app.js", timeout=5) as response:
        assert response.status == 200
        assert response.headers["Content-Type"] == "application/javascript"
    with urllib.request.urlopen(ui_env.base + "/assets/style.css", timeout=5) as response:
        assert response.status == 200
        assert response.headers["Content-Type"] == "text/css"


def test_ui_static_asset_traversal_blocked(ui_env):
    """Path traversal attempts to escape ui_dir must return 404."""
    status, body = _request(ui_env.base, "/assets/../../config.yaml")
    assert status == 404


def test_ui_missing_index_falls_back_to_legacy(tmp_path):
    """When ui_dir has no index.html, the daemon serves the legacy INDEX_HTML."""
    ui_dir = tmp_path / "ui" / "dist"
    ui_dir.mkdir(parents=True)
    # Don't create index.html - it should fall back to legacy
    config_path = tmp_path / "config.yaml"
    config_path.write_text(CONFIG_YAML, encoding="utf-8")
    config = load_config(config_path)
    store = Store(tmp_path / "homealarm.db")
    sensor_room = {
        "binary_sensor.fp2_bedroom": "bedroom",
        "binary_sensor.fp2_bathroom": "bathroom",
        "binary_sensor.fp300_living": "living",
    }
    tracker = PresenceTracker(config, sensor_room)
    card_dir = tmp_path / "card"
    card_dir.mkdir()
    (card_dir / "homealarm-card.js").write_text("// card\n", encoding="utf-8")
    server = serve(
        "127.0.0.1", 0, "tok", store, config, tracker,
        config_path=config_path, card_dir=card_dir, ui_dir=ui_dir,
    )
    server.rooms = {"bedroom": Room("bedroom", "Bedroom")}
    server.sensor_room = sensor_room
    base = f"http://127.0.0.1:{server.server_address[1]}"
    try:
        with urllib.request.urlopen(base + "/", timeout=5) as response:
            html = response.read().decode("utf-8")
        assert "Home Alarm" in html  # legacy title
    finally:
        server.shutdown()
        server.server_close()
