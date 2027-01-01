"""Rule engine for the home alarm daemon.

Evaluates the config's enabled rules against a presence snapshot. Rules fire
once and re-trip after a silent clear: `evaluate` returns the rules currently
tripped (it may return the same trip on each poll while the condition holds;
the main loop does the fire-once bookkeeping), and `resolve` reports when a
trip's condition no longer holds so the loop can clear it silently.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timedelta

from homealarm.config import Config, Rule
from homealarm.state import Snapshot


@dataclass
class Trip:
    room: str
    rule: Rule
    level: str
    fired_ts: datetime
    # the main loop suppresses non-persistent trips while multi-person is
    # active; persistent rules keep firing (spec: Pause)
    persistent: bool = False


def dwell_gt(minutes: int, snapshot: Snapshot, now: datetime, room: str) -> bool:
    """True when `room` has been continuously present for more than `minutes`."""
    if snapshot.current_room != room or snapshot.since is None:
        return False
    return now - snapshot.since > timedelta(minutes=minutes)


def present_still_gt(
    minutes: int, snapshot: Snapshot, now: datetime, room: str
) -> bool:
    """True when `room` has been continuously present for more than `minutes`.

    Controller ruling: sensor states are bool-only, so "present but not moving"
    is evaluated as continuous presence, the same as dwell keyed on presence.
    """
    return dwell_gt(minutes, snapshot, now, room)


def in_room_after(
    time: str, snapshot: Snapshot, now: datetime, room: str
) -> bool:
    """True when `room` is the current room and the clock has passed `time`."""
    if snapshot.current_room != room:
        return False
    hour, minute = (int(part) for part in time.split(":"))
    return (now.hour, now.minute) >= (hour, minute)


def temp_gt(
    degrees: float, snapshot: Snapshot, room: str
) -> bool:
    """True when `room`'s highest temperature exceeds `degrees`.

    None-safe: a room with no temperature reading does not trip.
    """
    env = snapshot.room_env.get(room)
    return (
        env is not None
        and env.temperature is not None
        and env.temperature > degrees
    )


class RuleEngine:
    def __init__(self, config: Config):
        self._config = config

    def evaluate(self, snapshot: Snapshot, now: datetime) -> list[Trip]:
        """Return a Trip for every enabled rule whose condition holds now."""
        trips = []
        for rule in self._config.rules:
            if not rule.enabled:
                continue
            if self._condition_holds(rule, snapshot, now):
                trips.append(
                    Trip(
                        room=rule.room,
                        rule=rule,
                        level=rule.severity,
                        fired_ts=now,
                        persistent=rule.persistent,
                    )
                )
        return trips

    def resolve(self, trip: Trip, snapshot: Snapshot, now: datetime) -> bool:
        """True when the trip's condition no longer holds (silent clear)."""
        return not self._condition_holds(trip.rule, snapshot, now)

    def _condition_holds(
        self, rule: Rule, snapshot: Snapshot, now: datetime
    ) -> bool:
        if rule.condition == "dwell_gt":
            return dwell_gt(rule.minutes, snapshot, now, rule.room)
        if rule.condition == "present_still_gt":
            return present_still_gt(rule.minutes, snapshot, now, rule.room)
        if rule.condition == "in_room_after":
            return in_room_after(rule.time, snapshot, now, rule.room)
        if rule.condition == "temp_gt":
            return temp_gt(rule.degrees, snapshot, rule.room)
        raise ValueError(f"unknown rule condition {rule.condition!r}")