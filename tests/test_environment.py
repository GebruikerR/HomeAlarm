"""Tests for derive_environment: per-room climate readings and averages."""

from homealarm.state import derive_environment


def _item(entity: str, state, device_class: str) -> dict:
    return {
        "entity_id": entity,
        "state": state,
        "attributes": {"device_class": device_class},
    }


def test_derive_environment_filters_and_averages():
    sensor_room = {
        "sensor.kitchen_temp_1": "kitchen",
        "sensor.kitchen_temp_2": "kitchen",
        "sensor.kitchen_hum": "kitchen",
        "sensor.kitchen_lux": "kitchen",
    }
    states = [
        _item("sensor.kitchen_temp_1", "23.5", "temperature"),
        _item("sensor.kitchen_temp_2", "25.0", "temperature"),
        _item("sensor.kitchen_hum", "44", "humidity"),
        _item("sensor.kitchen_lux", "140", "illuminance"),
        # mapped nowhere, but still counts for the global average
        _item("sensor.unmapped_temp", "30", "temperature"),
        # non-numeric HA states are skipped
        _item("sensor.dead_temp", "unavailable", "temperature"),
        # wrong device_class is skipped
        _item("sensor.garage_pressure", "1013", "pressure"),
    ]

    env = derive_environment(states, sensor_room)

    kitchen = env.room_env["kitchen"]
    assert kitchen.temperature == 25.0  # max of the room's sensors
    assert kitchen.humidity == 44.0
    assert kitchen.lux == 140.0
    assert env.avg_temperature == (23.5 + 25.0 + 30.0) / 3
    assert env.avg_humidity == 44.0
    assert "sensor.unmapped_temp" not in env.room_env


def test_derive_environment_empty():
    env = derive_environment([], {})
    assert env.room_env == {}
    assert env.avg_temperature is None
    assert env.avg_humidity is None