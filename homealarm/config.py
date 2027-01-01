"""Config schema and loader for the home alarm daemon.

The friendly YAML form (see config.example.yaml) is the background storage
format; the visual editor (Task 11) is the validated writer. This module maps
that friendly form onto the internal dataclasses and validates it.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

import yaml

_WHEN_AFTER = re.compile(r"^after (\d{2}:\d{2})$")
_WHEN_LONGER = re.compile(r"^longer than (\d+)m$")
_WHEN_STILL = re.compile(r"^still for longer than (\d+)m$")
_WHEN_HOTTER = re.compile(r"^hotter than (\d+(?:\.\d+)?)°?$")
_MINUTES = re.compile(r"^(\d+)m$")


@dataclass
class Room:
    id: str
    name: str


@dataclass
class Sensor:
    entity_id: str
    zones: list[str] = field(default_factory=list)
    multi_person: bool = False


@dataclass
class Rule:
    room: str
    condition: str  # one of dwell_gt, present_still_gt, in_room_after, temp_gt
    time: str | None  # "HH:MM" for in_room_after
    minutes: int | None  # threshold for dwell_gt / present_still_gt
    severity: str
    enabled: bool = True
    persistent: bool = False
    degrees: float | None = None  # threshold for temp_gt


@dataclass
class MultiPersonConfig:
    confirm_minutes: int
    single_confirm_minutes: int
    alarm_after_minutes: int | None = None
    alarm_hours: tuple[str, str] | None = None


@dataclass
class Config:
    sensors: list[Sensor] = field(default_factory=list)
    rules: list[Rule] = field(default_factory=list)
    levels: list[str] = field(default_factory=list)
    multiperson: MultiPersonConfig = field(
        default_factory=lambda: MultiPersonConfig(
            confirm_minutes=5, single_confirm_minutes=10
        )
    )
    notifiers: list[dict] = field(default_factory=list)
    recipients: list[dict] = field(default_factory=list)
    ignore_rooms: list[str] = field(default_factory=list)


def _parse_when(when: str) -> tuple[str, str | None, int | None, float | None]:
    """Map a friendly `when:` string to (condition, time, minutes, degrees)."""
    if m := _WHEN_AFTER.match(when):
        return "in_room_after", m.group(1), None, None
    if m := _WHEN_LONGER.match(when):
        return "dwell_gt", None, int(m.group(1)), None
    if m := _WHEN_STILL.match(when):
        return "present_still_gt", None, int(m.group(1)), None
    if m := _WHEN_HOTTER.match(when):
        return "temp_gt", None, None, float(m.group(1))
    raise ValueError(f"unrecognized rule 'when' value: {when!r}")


def _parse_minutes(value: str) -> int:
    if m := _MINUTES.match(str(value)):
        return int(m.group(1))
    raise ValueError(f"expected duration like '5m', got {value!r}")


def load_config(path: str | Path) -> Config:
    """Parse and validate the friendly YAML config at `path`."""
    raw = yaml.safe_load(Path(path).read_text(encoding="utf-8")) or {}
    return config_from_dict(raw)


def config_from_dict(raw: dict) -> Config:
    """Build and validate a Config from the friendly dict form.

    Rooms are discovered from Home Assistant; the config declares only
    sensors (by entity id), rules, levels, multi-person settings, notifiers,
    recipients, and `ignore_rooms`. Legacy `rooms:`/`room:` keys are not
    part of the schema and are ignored.
    """
    sensors = []
    for entry in raw.get("sensors") or []:
        sensors.append(
            Sensor(
                entity_id=entry["entity"],
                zones=list(entry.get("zones") or []),
                multi_person=bool(entry.get("count_people", False)),
            )
        )

    levels = list(raw.get("levels") or [])

    rules = []
    for entry in raw.get("rules") or []:
        condition, time, minutes, degrees = _parse_when(entry["when"])
        severity = entry["level"]
        if severity not in levels:
            raise ValueError(
                f"rule severity {severity!r} not in levels {levels!r}"
            )
        rules.append(
            Rule(
                room=entry["room"],
                condition=condition,
                time=time,
                minutes=minutes,
                degrees=degrees,
                severity=severity,
                enabled=bool(entry.get("enabled", True)),
                persistent=bool(entry.get("persistent", False)),
            )
        )

    mp = raw.get("multi_person") or {}
    multiperson = MultiPersonConfig(
        confirm_minutes=_parse_minutes(mp.get("confirm", "5m")),
        single_confirm_minutes=_parse_minutes(mp.get("back_to_single", "10m")),
        alarm_after_minutes=(
            _parse_minutes(mp["alarm_after"]) if mp.get("alarm_after") else None
        ),
        alarm_hours=(
            tuple(mp["alarm_between"]) if mp.get("alarm_between") else None
        ),
    )

    notify = raw.get("notify") or {}
    return Config(
        sensors=sensors,
        rules=rules,
        levels=levels,
        multiperson=multiperson,
        notifiers=list(raw.get("notifiers") or []),
        recipients=list(notify.get("recipients") or []),
        ignore_rooms=list(raw.get("ignore_rooms") or []),
    )


def dump_config(config: Config) -> dict:
    """Serialize a Config back to the friendly dict form (YAML-ready)."""
    return {
        "sensors": [
            {
                "entity": sensor.entity_id,
                "zones": list(sensor.zones),
                "count_people": sensor.multi_person,
            }
            for sensor in config.sensors
        ],
        "levels": list(config.levels),
        "rules": [
            {
                "room": rule.room,
                "when": _when_string(rule),
                "level": rule.severity,
                "enabled": rule.enabled,
                "persistent": rule.persistent,
            }
            for rule in config.rules
        ],
        "multi_person": {
            "confirm": f"{config.multiperson.confirm_minutes}m",
            "back_to_single": (
                f"{config.multiperson.single_confirm_minutes}m"
            ),
            **(
                {"alarm_after": f"{config.multiperson.alarm_after_minutes}m"}
                if config.multiperson.alarm_after_minutes is not None
                else {}
            ),
            **(
                {"alarm_between": list(config.multiperson.alarm_hours)}
                if config.multiperson.alarm_hours is not None
                else {}
            ),
        },
        "notify": {"recipients": [dict(r) for r in config.recipients]},
        "notifiers": [dict(n) for n in config.notifiers],
        "ignore_rooms": list(config.ignore_rooms),
    }


def _when_string(rule: Rule) -> str:
    if rule.condition == "in_room_after":
        return f"after {rule.time}"
    if rule.condition == "dwell_gt":
        return f"longer than {rule.minutes}m"
    if rule.condition == "present_still_gt":
        return f"still for longer than {rule.minutes}m"
    if rule.condition == "temp_gt":
        return f"hotter than {rule.degrees:g}°"
    raise ValueError(f"unknown rule condition {rule.condition!r}")
