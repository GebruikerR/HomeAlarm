import json
from datetime import datetime

import pytest

from homealarm.ha import FakeHA, HAClient
from homealarm.rules import Rule, Trip
from homealarm.state import Snapshot


class _FakeResponse:
    def __init__(self, payload):
        self._payload = payload

    def read(self):
        return json.dumps(self._payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False


def _snapshot(occupied=("bedroom",), multi=False):
    return Snapshot(
        current_room="bedroom" if occupied else None,
        since=datetime(2026, 12, 29, 8, 0),
        room_last_seen={},
        occupied_rooms=set(occupied),
        target_counts={"binary_sensor.fp2_living": 2} if multi else {},
    )


def _trip(room="bedroom", level="urgent"):
    rule = Rule(
        room=room, condition="dwell_gt", time=None, minutes=60, severity=level
    )
    return Trip(
        room=room, rule=rule, level=level, fired_ts=datetime(2026, 12, 29, 9, 0)
    )


def test_get_states_maps_sensors(monkeypatch):
    calls = []

    def fake_urlopen(request, timeout=None):
        calls.append(request)
        return _FakeResponse(
            [
                {"entity_id": "binary_sensor.fp2_bedroom", "state": "on"},
                {"entity_id": "binary_sensor.fp2_bathroom", "state": "off"},
            ]
        )

    monkeypatch.setattr("homealarm.ha.urlopen", fake_urlopen)
    client = HAClient("http://ha.local:8123", "token123")
    states = client.get_states(
        ["binary_sensor.fp2_bedroom", "binary_sensor.fp2_bathroom",
         "binary_sensor.missing"]
    )
    assert states == {
        "binary_sensor.fp2_bedroom": True,
        "binary_sensor.fp2_bathroom": False,
        "binary_sensor.missing": False,
    }
    assert calls[0].full_url == "http://ha.local:8123/api/states"
    assert calls[0].get_header("Authorization") == "Bearer token123"


def test_write_back_posts_entities(monkeypatch):
    posted = []

    def fake_urlopen(request, timeout=None):
        posted.append(
            (request.full_url, json.loads(request.data.decode("utf-8")))
        )
        return _FakeResponse({})

    monkeypatch.setattr("homealarm.ha.urlopen", fake_urlopen)
    client = HAClient("http://ha.local:8123/", "token123")
    client.write_back(_snapshot(), [_trip()])

    urls = [url for url, _ in posted]
    assert urls == [
        "http://ha.local:8123/api/states/sensor.homealarm",
        "http://ha.local:8123/api/states/binary_sensor.homealarm_multi_person",
    ]
    sensor_body = posted[0][1]
    assert sensor_body["attributes"]["current_room"] == "bedroom"
    assert sensor_body["attributes"]["occupied_rooms"] == ["bedroom"]
    assert sensor_body["attributes"]["multi_person"] is False
    assert sensor_body["attributes"]["alarms"] == [
        {"room": "bedroom", "level": "urgent"}
    ]
    assert posted[1][1]["state"] == "off"


def test_write_back_multi_person_on(monkeypatch):
    posted = []

    def fake_urlopen(request, timeout=None):
        posted.append(
            (request.full_url, json.loads(request.data.decode("utf-8")))
        )
        return _FakeResponse({})

    monkeypatch.setattr("homealarm.ha.urlopen", fake_urlopen)
    client = HAClient("http://ha.local:8123", "token123")
    client.write_back(_snapshot(occupied=(), multi=True), [])
    assert posted[0][1]["attributes"]["multi_person"] is True
    assert posted[1][1]["state"] == "on"


def test_fake_ha_get_states_and_write_back():
    fake = FakeHA()
    fake.set_state("binary_sensor.fp2_bedroom", "on")
    assert fake.get_states(["binary_sensor.fp2_bedroom", "nope"]) == {
        "binary_sensor.fp2_bedroom": True,
        "nope": False,
    }
    fake.write_back(_snapshot(), [_trip()])
    assert fake.posted["sensor.homealarm"]["attributes"]["current_room"] == "bedroom"
    assert fake.posted["binary_sensor.homealarm_multi_person"]["state"] == "off"