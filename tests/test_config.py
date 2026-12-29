from pathlib import Path

import pytest

from homealarm.config import load_config

EXAMPLE = Path(__file__).resolve().parents[1] / "config.example.yaml"


def test_load_valid_config():
    cfg = load_config(EXAMPLE)

    # rooms
    assert len(cfg.rooms) == 6
    assert cfg.rooms["bedroom"].name == "Bedroom"
    assert cfg.rooms["hall"].name == "Hall & front door"

    # sensors: friendly keys mapped to dataclass fields
    assert len(cfg.sensors) == 3
    fp2_bedroom = cfg.sensors[0]
    assert fp2_bedroom.entity_id == "binary_sensor.fp2_bedroom"
    assert fp2_bedroom.room == "bedroom"
    assert fp2_bedroom.zones == ["bed", "walkpast"]
    assert fp2_bedroom.multi_person is True
    assert cfg.sensors[1].zones == []
    assert cfg.sensors[1].multi_person is False

    # levels
    assert cfg.levels == ["normal", "urgent", "attention"]

    # rules: when -> condition/time/minutes, level -> severity
    assert len(cfg.rules) == 3
    bedroom_rule, bathroom_rule, living_rule = cfg.rules
    assert bedroom_rule.room == "bedroom"
    assert bedroom_rule.condition == "in_room_after"
    assert bedroom_rule.time == "09:30"
    assert bedroom_rule.minutes is None
    assert bedroom_rule.severity == "urgent"
    assert bedroom_rule.enabled is True
    assert bedroom_rule.persistent is False

    assert bathroom_rule.condition == "dwell_gt"
    assert bathroom_rule.time is None
    assert bathroom_rule.minutes == 60

    assert living_rule.condition == "present_still_gt"
    assert living_rule.minutes == 120
    assert living_rule.persistent is True

    # multi_person: "5m" -> 5 minutes
    assert cfg.multiperson.confirm_minutes == 5
    assert cfg.multiperson.single_confirm_minutes == 10
    assert cfg.multiperson.alarm_after_minutes == 30
    assert cfg.multiperson.alarm_hours == ("22:00", "07:00")

    # notify.recipients
    assert [(r["name"], r["via"]) for r in cfg.recipients] == [
        ("Alice", "telegram"),
        ("Bob", "telegram"),
    ]


def test_invalid_sensor_room_rejected(tmp_path):
    bad = tmp_path / "bad.yaml"
    bad.write_text(
        "rooms:\n"
        "  bedroom: { name: Bedroom }\n"
        "sensors:\n"
        "  - entity: binary_sensor.fp2_kitchen\n"
        "    room: kitchen\n",
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="kitchen"):
        load_config(bad)