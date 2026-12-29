from datetime import datetime, timedelta

from homealarm.config import Config, MultiPersonConfig, Room, Rule, Sensor
from homealarm.rules import RuleEngine, Trip
from homealarm.state import Snapshot

T0 = datetime(2026, 12, 29, 8, 0, 0)


def make_config(rules: list[Rule]) -> Config:
    return Config(
        rooms={
            "bedroom": Room(id="bedroom", name="Bedroom"),
            "bathroom": Room(id="bathroom", name="Bathroom"),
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
        rules=rules,
        levels=["normal", "urgent"],
        multiperson=MultiPersonConfig(
            confirm_minutes=5, single_confirm_minutes=10
        ),
        notifiers=[],
        recipients=[],
    )


def snapshot_in(room: str, since: datetime) -> Snapshot:
    return Snapshot(
        current_room=room,
        since=since,
        room_last_seen={},
        occupied_rooms={room},
        target_counts={},
    )


def test_dwell_gt_trips_after_threshold():
    rule = Rule(
        room="bathroom",
        condition="dwell_gt",
        time=None,
        minutes=60,
        severity="urgent",
    )
    engine = RuleEngine(make_config([rule]))
    snap = snapshot_in("bathroom", since=T0)

    # 59 minutes of continuous presence: below the 60m threshold
    assert engine.evaluate(snap, T0 + timedelta(minutes=59)) == []

    # 61 minutes: trips, with room/rule/level/fired_ts on the Trip
    now = T0 + timedelta(minutes=61)
    trips = engine.evaluate(snap, now)
    assert len(trips) == 1
    trip = trips[0]
    assert isinstance(trip, Trip)
    assert trip.room == "bathroom"
    assert trip.rule is rule
    assert trip.level == "urgent"
    assert trip.fired_ts == now

    # silent clear: leaving the room resolves the trip
    left = Snapshot(
        current_room=None,
        since=None,
        room_last_seen={"bathroom": now},
        occupied_rooms=set(),
        target_counts={},
    )
    assert engine.resolve(trip, left, now) is True
    # still present and still over the threshold: not resolved
    assert engine.resolve(trip, snap, now + timedelta(minutes=1)) is False


def test_in_room_after_and_present_still():
    bedroom_rule = Rule(
        room="bedroom",
        condition="in_room_after",
        time="09:30",
        minutes=None,
        severity="urgent",
    )
    living_rule = Rule(
        room="living",
        condition="present_still_gt",
        time=None,
        minutes=120,
        severity="urgent",
    )
    engine = RuleEngine(make_config([bedroom_rule, living_rule]))

    # in_room_after: bedroom present, but the clock has not passed 09:30 yet
    bedroom = snapshot_in("bedroom", since=T0)
    assert engine.evaluate(bedroom, datetime(2026, 12, 29, 9, 29, 59)) == []
    # at 09:30 it trips
    at_nine_thirty = datetime(2026, 12, 29, 9, 30, 0)
    trips = engine.evaluate(bedroom, at_nine_thirty)
    assert [t.rule for t in trips] == [bedroom_rule]
    # not in the bedroom anymore: resolved
    assert (
        engine.resolve(trips[0], snapshot_in("bathroom", T0), at_nine_thirty)
        is True
    )

    # present_still_gt: continuous presence for over the threshold (controller
    # ruling: bool-only states, so "not moving" is continuous presence)
    living = snapshot_in("living", since=T0)
    assert engine.evaluate(living, T0 + timedelta(minutes=119)) == []
    trips = engine.evaluate(living, T0 + timedelta(minutes=121))
    assert [t.rule for t in trips] == [living_rule]
    assert trips[0].level == "urgent"

def test_persistent_rule_fires_while_multiperson():
    persistent_rule = Rule(
        room="bathroom",
        condition="present_still_gt",
        time=None,
        minutes=60,
        severity="urgent",
        persistent=True,
    )
    other_rule = Rule(
        room="bathroom",
        condition="dwell_gt",
        time=None,
        minutes=60,
        severity="normal",
    )
    engine = RuleEngine(make_config([persistent_rule, other_rule]))

    # multi-person snapshot: bathroom is the current room, a second person is
    # in the living room (FP300 target count 2, two occupied rooms)
    snap = Snapshot(
        current_room="bathroom",
        since=T0,
        room_last_seen={},
        occupied_rooms={"bathroom", "living"},
        target_counts={"binary_sensor.fp300_living": 2},
    )
    now = T0 + timedelta(minutes=61)
    trips = engine.evaluate(snap, now)

    # evaluate stays pure over snapshot/now: both enabled rules trip. The main
    # loop suppresses non-persistent trips while detector.paused; persistent
    # rules keep firing because the trip carries the flag.
    assert [t.rule for t in trips] == [persistent_rule, other_rule]
    assert trips[0].persistent is True
    assert trips[1].persistent is False
