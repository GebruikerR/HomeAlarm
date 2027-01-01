"""Presence state machine for the home alarm daemon.

Tracks which rooms are occupied from HA binary sensor states, the current
room with its entry time, per-room last-seen times, and FP300 target counts
for multi-person sensors. Rooms with zero sensors can never be occupied.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from homealarm.config import Config


@dataclass
class RoomEnv:
    temperature: float | None = None
    humidity: float | None = None
    lux: float | None = None


@dataclass
class Environment:
    room_env: dict[str, RoomEnv] = field(default_factory=dict)
    avg_temperature: float | None = None
    avg_humidity: float | None = None


def derive_environment(
    states: list[dict[str, Any]], sensor_room: dict[str, str]
) -> Environment:
    """Derive per-room climate readings and global averages from HA states.

    Keeps entities whose attributes.device_class is temperature/humidity/
    illuminance and whose state parses as a float; everything else
    ("unavailable", "unknown", unknown device classes, non-numeric states)
    is skipped. temperature is the max of a room's sensors; humidity and
    lux are the means. avg_temperature/avg_humidity average over ALL
    numeric temperature/humidity sensors, mapped or not.
    """
    device_classes = {"temperature", "humidity", "illuminance"}
    numeric = {}
    for item in states:
        entity_id = item.get("entity_id", "")
        state = item.get("state")
        device_class = item.get("attributes", {}).get("device_class")
        if device_class not in device_classes:
            continue
        if not _is_float(state):
            continue
        if str(state).lower() in {"unknown", "unavailable"}:
            continue
        numeric[entity_id] = float(state)

    sums: dict[str, list[float]] = {}
    for entity_id, value in numeric.items():
        device_class = None
        for item in states:
            if item.get("entity_id") == entity_id:
                device_class = item.get("attributes", {}).get("device_class")
                break
        key = (sensor_room.get(entity_id), device_class)
        sums.setdefault(key, []).append(value)

    room_env: dict[str, RoomEnv] = {}
    for (room, device_class), values in sums.items():
        if room is None:
            continue
        entry = room_env.setdefault(room, RoomEnv())
        if device_class == "temperature":
            entry.temperature = max(values)
        elif device_class == "humidity":
            entry.humidity = sum(values) / len(values)
        else:
            entry.lux = sum(values) / len(values)

    temperatures = [
        value for (_, device_class), values in sums.items()
        if device_class == "temperature"
        for value in values
    ]
    humidities = [
        value for (_, device_class), values in sums.items()
        if device_class == "humidity"
        for value in values
    ]
    return Environment(
        room_env=room_env,
        avg_temperature=(
            sum(temperatures) / len(temperatures) if temperatures else None
        ),
        avg_humidity=(sum(humidities) / len(humidities) if humidities else None),
    )


def _is_float(value: Any) -> bool:
    try:
        float(value)
    except (TypeError, ValueError):
        return False
    return True


@dataclass
class Snapshot:
    current_room: str | None
    since: datetime | None
    room_last_seen: dict[str, datetime]
    occupied_rooms: set[str]
    target_counts: dict[str, int]
    room_env: dict[str, RoomEnv] = field(default_factory=dict)
    avg_temperature: float | None = None
    avg_humidity: float | None = None


class PresenceTracker:
    def __init__(self, config: Config,
                 sensor_room: dict[str, str] | None = None):
        if sensor_room is None:
            # rooms are discovered from HA; before the first discovery
            # refresh no sensor maps to a room yet
            sensor_room = {}
        self._room_of = dict(sensor_room)
        self._room_order = _room_order(self._room_of)
        self._count_entities = [
            s.entity_id for s in config.sensors if s.multi_person
        ]
        self._current_room: str | None = None
        self._since: datetime | None = None
        self._room_last_seen: dict[str, datetime] = {}
        # last snapshot produced by update(); the HTTP API serves it
        self.last_snapshot: Snapshot | None = None

    def rebind(self, sensor_room: dict[str, str]) -> None:
        """Swap the sensor->room mapping after a discovery refresh.

        `_room_of`/`_room_order` are replaced; `_current_room`, `_since`
        and `_room_last_seen` survive so presence state is not reset.
        """
        self._room_of = dict(sensor_room)
        self._room_order = _room_order(self._room_of)

    def update(
        self,
        states: dict[str, bool],
        now: datetime,
        environment: Environment | None = None,
    ) -> Snapshot:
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
            room_env=(environment.room_env if environment else {}),
            avg_temperature=(environment.avg_temperature if environment else None),
            avg_humidity=(environment.avg_humidity if environment else None),
        )
        return self.last_snapshot


def _room_order(room_of: dict[str, str]) -> list[str]:
    """Distinct rooms in first-seen sensor order."""
    order: list[str] = []
    for room in room_of.values():
        if room not in order:
            order.append(room)
    return order


def _count_value(value) -> int:
    """Map a states value to a target count: True -> 1, int -> itself, else 0."""
    if isinstance(value, bool):
        return int(value)
    if isinstance(value, int):
        return value
    return 0