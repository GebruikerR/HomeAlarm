"""Tests for multi-person detection with debounce."""

from datetime import datetime, timedelta

from homealarm.config import Config, MultiPersonConfig, Room, Sensor
from homealarm.multiperson import MultiPersonDetector
from homealarm.state import Snapshot

T0 = datetime(2026, 12, 29, 12, 0)


def make_config(**mp_kwargs) -> Config:
    defaults = dict(confirm_minutes=5, single_confirm_minutes=10)
    defaults.update(mp_kwargs)
    return Config(
        rooms={
            "bedroom": Room(id="bedroom", name="Bedroom"),
            "living": Room(id="living", name="Living room"),
        },
        sensors=[
            Sensor(entity_id="binary_sensor.fp2_bedroom", room="bedroom"),
            Sensor(entity_id="binary_sensor.fp300_living", room="living"),
        ],
        rules=[],
        levels=["urgent"],
        multiperson=MultiPersonConfig(**defaults),
        notifiers=[],
        recipients=[],
    )


def snapshot(occupied: set[str], counts: dict[str, int] | None = None) -> Snapshot:
    return Snapshot(
        current_room=None,
        since=None,
        room_last_seen={},
        occupied_rooms=set(occupied),
        target_counts=dict(counts or {}),
    )


def test_overlap_under_confirm_does_not_flip():
    detector = MultiPersonDetector(make_config())
    both = snapshot({"bedroom", "living"})
    # two rooms occupied, but only 3 minutes: under the 5m confirm window
    assert detector.update(both, T0) is False
    assert detector.update(both, T0 + timedelta(minutes=3)) is False
    assert detector.paused is False

    # a second person entering the FP300 view (target count 2) under the
    # confirm window must not flip either
    counts = snapshot({"living"}, counts={"binary_sensor.fp300_living": 2})
    assert detector.update(counts, T0 + timedelta(minutes=4)) is False
    assert detector.paused is False

    # the FP300 positive path: target count 2 held for the full confirm
    # window flips multi-person and sets paused
    fp300 = MultiPersonDetector(make_config())
    assert fp300.update(counts, T0) is False
    assert fp300.update(counts, T0 + timedelta(minutes=5)) is True
    assert fp300.paused is True


def test_reset_on_return_to_single():
    detector = MultiPersonDetector(make_config())
    both = snapshot({"bedroom", "living"})
    single = snapshot({"bedroom"})

    # multi-person activates after the 5m confirm window
    assert detector.update(both, T0) is False
    assert detector.update(both, T0 + timedelta(minutes=5)) is True
    assert detector.paused is True

    # single-person for 10m returns to single mode
    assert detector.update(single, T0 + timedelta(minutes=6)) is True
    assert detector.paused is True
    assert detector.update(single, T0 + timedelta(minutes=16)) is False
    assert detector.paused is False

    # all timers reset: a fresh momentary overlap does not flip, and a
    # full confirm window is required again before multi-person returns
    assert detector.update(both, T0 + timedelta(minutes=17)) is False
    assert detector.paused is False
    assert detector.update(both, T0 + timedelta(minutes=22)) is True
    assert detector.paused is True

def test_multi_person_alarm_by_hours():
    config = make_config(alarm_after_minutes=30, alarm_hours=("22:00", "07:00"))

    # night window: hours alarm fires while multi-person is active
    detector = MultiPersonDetector(config)
    both = snapshot({"bedroom", "living"})
    night = T0.replace(hour=23)
    detector.update(both, night)
    assert detector.update(both, night + timedelta(minutes=5)) is True
    assert detector.alarm_due(night + timedelta(minutes=5)) is True

    # outside the window the hours alarm stays quiet
    day = T0.replace(hour=12)
    day_detector = MultiPersonDetector(config)
    day_detector.update(both, day)
    assert day_detector.update(both, day + timedelta(minutes=5)) is True
    assert day_detector.alarm_due(day + timedelta(minutes=5)) is False

    # duration alarm: multi-person held longer than alarm_after_minutes
    assert day_detector.alarm_due(day + timedelta(minutes=20)) is False
    assert day_detector.alarm_due(day + timedelta(minutes=36)) is True

    # not paused: no alarms at all
    fresh = MultiPersonDetector(config)
    assert fresh.alarm_due(night) is False
