from datetime import datetime, timedelta

from homealarm.config import Config, MultiPersonConfig, Room, Sensor
from homealarm.state import PresenceTracker

T0 = datetime(2026, 12, 29, 8, 0, 0)
T1 = T0 + timedelta(minutes=5)
T2 = T0 + timedelta(minutes=10)


def make_config() -> Config:
    return Config(
        rooms={
            "bedroom": Room(id="bedroom", name="Bedroom"),
            "bathroom": Room(id="bathroom", name="Bathroom"),
            "garage": Room(id="garage", name="Garage"),  # no sensors
            "living": Room(id="living", name="Living room"),
        },
        sensors=[
            Sensor(entity_id="binary_sensor.fp2_bedroom", room="bedroom"),
            Sensor(entity_id="binary_sensor.fp2_bathroom", room="bathroom"),
            Sensor(
                entity_id="binary_sensor.fp300_living",
                room="living",
                multi_person=True,
            ),
        ],
        rules=[],
        levels=["normal", "urgent"],
        multiperson=MultiPersonConfig(
            confirm_minutes=5, single_confirm_minutes=10
        ),
        notifiers=[],
        recipients=[],
    )


def test_current_room_follows_presence():
    tracker = PresenceTracker(make_config())

    snap = tracker.update({"binary_sensor.fp2_bedroom": True}, T0)
    assert snap.current_room == "bedroom"
    assert snap.since == T0
    assert snap.occupied_rooms == {"bedroom"}

    # still on: since is kept, not reset
    snap = tracker.update({"binary_sensor.fp2_bedroom": True}, T1)
    assert snap.current_room == "bedroom"
    assert snap.since == T0

    # goes off: last_seen updated, current cleared
    snap = tracker.update({"binary_sensor.fp2_bedroom": False}, T2)
    assert snap.current_room is None
    assert snap.since is None
    assert snap.room_last_seen == {"bedroom": T2}
    assert snap.occupied_rooms == set()


def test_room_with_no_sensor_never_occupied():
    tracker = PresenceTracker(make_config())

    snap = tracker.update({"binary_sensor.fp2_bathroom": True}, T0)
    assert "garage" not in snap.occupied_rooms
    # unknown entity ids are ignored too
    snap = tracker.update(
        {"binary_sensor.unknown": True, "binary_sensor.fp2_bathroom": True}, T0
    )
    assert snap.occupied_rooms == {"bathroom"}
    assert snap.current_room == "bathroom"


def test_tracker_occupies_rooms_from_injected_sensor_room_map():
    # the injected map, not the config's per-sensor room, decides occupancy
    tracker = PresenceTracker(
        make_config(), {"binary_sensor.fp2_bedroom": "living"}
    )

    snap = tracker.update({"binary_sensor.fp2_bedroom": True}, T0)
    assert snap.occupied_rooms == {"living"}
    assert snap.current_room == "living"


def test_sensor_absent_from_map_occupies_nothing():
    tracker = PresenceTracker(
        make_config(), {"binary_sensor.fp2_bathroom": "bathroom"}
    )

    snap = tracker.update(
        {"binary_sensor.fp2_bedroom": True, "binary_sensor.fp2_bathroom": True},
        T0,
    )
    assert snap.occupied_rooms == {"bathroom"}
    assert snap.current_room == "bathroom"


def test_rebind_swaps_mapping_and_keeps_current_room_and_last_seen():
    tracker = PresenceTracker(
        make_config(), {"binary_sensor.fp2_bedroom": "bedroom"}
    )
    snap = tracker.update({"binary_sensor.fp2_bedroom": True}, T0)
    assert snap.current_room == "bedroom" and snap.since == T0

    tracker.rebind({"binary_sensor.fp2_bedroom": "living"})
    # current room and entry time survive the rebind ...
    assert tracker._current_room == "bedroom"
    assert tracker._since == T0
    # ... and the room moved under the sensor: since resets, old room gets
    # its last-seen stamp
    snap = tracker.update({"binary_sensor.fp2_bedroom": True}, T1)
    assert snap.current_room == "living"
    assert snap.since == T1
    assert snap.room_last_seen == {"bedroom": T1}


def test_rebind_keeps_room_last_seen_when_room_goes_idle():
    tracker = PresenceTracker(
        make_config(), {"binary_sensor.fp2_bedroom": "bedroom"}
    )
    tracker.update({"binary_sensor.fp2_bedroom": True}, T0)
    tracker.update({"binary_sensor.fp2_bedroom": False}, T1)

    tracker.rebind({"binary_sensor.fp2_bedroom": "living"})
    assert tracker._current_room is None
    assert tracker._room_last_seen == {"bedroom": T1}


def test_target_counts_for_multi_person_sensors():
    tracker = PresenceTracker(make_config())

    snap = tracker.update(
        {
            "binary_sensor.fp300_living": 2,
            "binary_sensor.fp2_bedroom": True,
        },
        T0,
    )
    assert snap.target_counts == {"binary_sensor.fp300_living": 2}
    assert snap.occupied_rooms == {"bedroom", "living"}
    assert snap.current_room == "bedroom"  # first occupied room in config order

    # off again: count drops to zero
    snap = tracker.update({"binary_sensor.fp300_living": 0}, T1)
    assert snap.target_counts == {"binary_sensor.fp300_living": 0}