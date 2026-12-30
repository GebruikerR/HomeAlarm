"""End-to-end daemon test against the real fake HA server.

Uses the REAL `homealarm.discovery.discover` and the REAL
`homealarm.ha.HAClient` over real sockets against `tests/fake_ha.py`, the
real `homealarm.api.serve` API server, and `AlarmDaemon` with a fake clock:
discovery maps the sensor to its room, /state shows occupancy, /timeline
contains the urgent alarm, and the fake records the HA write-back.
"""

import json
import urllib.request
from datetime import datetime, timedelta

from homealarm.__main__ import AlarmDaemon
from homealarm.api import serve
from homealarm.config import Room, config_from_dict
from homealarm.discovery import discover
from homealarm.ha import HAClient
from homealarm.store import Store
from tests.fake_ha import FakeHA

T0 = datetime(2026, 12, 30, 9, 0)


def _get(server, path):
    url = f"http://127.0.0.1:{server.server_address[1]}{path}"
    with urllib.request.urlopen(url, timeout=5) as response:
        return json.loads(response.read().decode())


def test_daemon_against_fake_ha_discovers_tracks_fires_and_writes_back(tmp_path):
    ha = FakeHA()
    ha.start()
    try:
        ha.areas = {"kitchen": "Keuken"}
        ha.entities = [{"entity_id": "binary_sensor.presencekitchen",
                        "area_id": "kitchen", "device_id": None}]
        ha.states = {"binary_sensor.presencekitchen": "on"}

        config = config_from_dict({
            "levels": ["normal", "urgent"],
            "sensors": [{"entity": "binary_sensor.presencekitchen"}],
            "rules": [{"room": "kitchen", "when": "longer than 5m",
                       "level": "urgent", "enabled": True}],
        })
        store = Store(tmp_path / "homealarm.db")
        server = serve("127.0.0.1", 0, "tok", store, config, None,
                       config_path=tmp_path / "config.yaml")
        client = HAClient(ha.base_url, "token123")
        daemon = AlarmDaemon(
            config, client, store, [],
            now=lambda: T0,
            api=server,
            discover_fn=discover,
        )
        server.tracker = daemon.tracker

        # real discovery over the websocket: sensor mapped to its room
        assert daemon.rooms == {"kitchen": Room(id="kitchen", name="Keuken")}
        assert daemon.sensor_room == {
            "binary_sensor.presencekitchen": "kitchen"}

        # three poll cycles 10m apart: occupancy, then the dwell rule fires
        daemon.poll(T0)
        daemon.poll(T0 + timedelta(minutes=10))
        daemon.poll(T0 + timedelta(minutes=20))

        # /state shows the kitchen occupied
        state = _get(server, "/state")
        assert state["current_room"] == "kitchen"
        assert "kitchen" in state["occupied_rooms"]

        # /timeline contains the urgent alarm (and the kitchen enter event)
        timeline = _get(server, "/timeline?day=2026-12-30")["events"]
        assert any(item["kind"] == "alarm" and item["room"] == "kitchen"
                   and item["level"] == "urgent" for item in timeline)
        assert any(item["kind"] == "enter" and item["room"] == "kitchen"
                   for item in timeline)

        # the write-back reached the fake HA over real HTTP POSTs
        summary = [w for w in ha.writes
                   if w["entity_id"] == "sensor.homealarm"]
        assert summary, f"no write-back recorded; writes={ha.writes}"
        attributes = summary[0]["body"]["attributes"]
        assert attributes["current_room"] == "kitchen"
        assert attributes["occupied_rooms"] == ["kitchen"]
        assert any(w["entity_id"] == "binary_sensor.homealarm_multi_person"
                   for w in ha.writes)
    finally:
        ha.stop()