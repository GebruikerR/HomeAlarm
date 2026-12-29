"""Presence state machine for the home alarm daemon.

Tracks which rooms are occupied from HA binary sensor states, the current
room with its entry time, per-room last-seen times, and FP300 target counts
for multi-person sensors. Rooms with zero sensors can never be occupied.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime

from homealarm.config import Config


@dataclass
class Snapshot:
    current_room: str | None
    since: datetime | None
    room_last_seen: dict[str, datetime]
    occupied_rooms: set[str]
    target_counts: dict[str, int]


class PresenceTracker:
    def __init__(self, config: Config):
        self._room_of = {s.entity_id: s.room for s in config.sensors}
        self._room_order: list[str] = []
        for room in self._room_of.values():
            if room not in self._room_order:
                self._room_order.append(room)
        self._count_entities = [
            s.entity_id for s in config.sensors if s.multi_person
        ]
        self._current_room: str | None = None
        self._since: datetime | None = None
        self._room_last_seen: dict[str, datetime] = {}
        # last snapshot produced by update(); the HTTP API serves it
        self.last_snapshot: Snapshot | None = None

    def update(self, states: dict[str, bool], now: datetime) -> Snapshot:
        occupied: set[str] = set()
        for entity_id, room in self._room_of.items():
            if states.get(entity_id):
                occupied.add(room)

        target_counts = {
            entity_id: _count_value(states.get(entity_id))
            for entity_id in self._count_entities
        }

        if self._current_room is not None and self._current_room in occupied:
            # still in the current room: keep `since`
            pass
        elif occupied:
            # follow the first occupied room in config order
            if self._current_room is not None:
                self._room_last_seen[self._current_room] = now
            self._current_room = next(
                room for room in self._room_order if room in occupied
            )
            self._since = now
        else:
            if self._current_room is not None:
                self._room_last_seen[self._current_room] = now
            self._current_room = None
            self._since = None

        self.last_snapshot = Snapshot(
            current_room=self._current_room,
            since=self._since,
            room_last_seen=dict(self._room_last_seen),
            occupied_rooms=occupied,
            target_counts=target_counts,
        )
        return self.last_snapshot


def _count_value(value) -> int:
    """Map a states value to a target count: True -> 1, int -> itself, else 0."""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    return 0