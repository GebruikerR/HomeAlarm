from pathlib import Path

from homealarm.config import config_from_dict, dump_config, load_config

EXAMPLE = Path(__file__).resolve().parents[1] / "config.example.yaml"


def test_load_valid_config():
    cfg = load_config(EXAMPLE)

    # rooms come from Home Assistant now; the config schema has no rooms
    assert not hasattr(cfg, "rooms")
    assert cfg.ignore_rooms == []

    # sensors: friendly keys mapped to dataclass fields
    assert len(cfg.sensors) == 3
    bedroom = cfg.sensors[0]
    assert bedroom.entity_id == "binary_sensor.presence_bedroom"
    assert not hasattr(bedroom, "room")
    assert bedroom.zones == []
    assert bedroom.multi_person is False
    assert cfg.sensors[1].zones == []
    assert cfg.sensors[1].multi_person is False
    assert cfg.sensors[2].zones == ["sofa", "table"]
    assert cfg.sensors[2].multi_person is True

    # levels
    assert cfg.levels == ["normal", "urgent"]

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

    assert living_rule.room == "living_room"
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
        ("caregiver-1", "telegram"),
        ("caregiver-2", "telegram"),
    ]


def test_new_shape_round_trip():
    raw = {
        "sensors": [
            {"entity": "binary_sensor.presence_bedroom",
             "zones": ["bed"], "count_people": True},
            {"entity": "binary_sensor.presence_living_room"},
        ],
        "levels": ["normal", "urgent"],
        "rules": [{"room": "bedroom", "when": "after 09:30",
                   "level": "urgent"}],
        "ignore_rooms": ["garage"],
    }
    cfg = config_from_dict(raw)
    assert cfg.ignore_rooms == ["garage"]
    assert not hasattr(cfg, "rooms")
    assert not hasattr(cfg.sensors[0], "room")
    assert cfg.sensors[0].zones == ["bed"]
    assert not hasattr(cfg.sensors[1], "room")

    dumped = dump_config(cfg)
    assert dumped["ignore_rooms"] == ["garage"]
    assert "rooms" not in dumped
    assert "room" not in dumped["sensors"][0]

    again = config_from_dict(dumped)
    assert again.ignore_rooms == ["garage"]
    assert not hasattr(again.sensors[0], "room")
    assert again.sensors[0].zones == ["bed"]


def test_legacy_rooms_and_room_keys_ignored():
    # the legacy `rooms:` block and per-sensor `room:` keys are gone from
    # the schema: they load without error and are simply not part of Config
    cfg = config_from_dict({"rooms": {"bedroom": {"name": "Bedroom"}},
                            "sensors": [{"entity": "binary_sensor.a",
                                         "room": "bedroom"}]})
    assert cfg.sensors[0].entity_id == "binary_sensor.a"
    assert not hasattr(cfg, "rooms")
    assert not hasattr(cfg.sensors[0], "room")
    assert cfg.ignore_rooms == []


def test_legacy_keys_are_not_dumped():
    cfg = config_from_dict({"rooms": {"bedroom": {"name": "Bedroom"}},
                            "sensors": [{"entity": "binary_sensor.a",
                                         "room": "bedroom"}]})
    dumped = dump_config(cfg)
    assert "rooms" not in dumped
    assert "room" not in dumped["sensors"][0]
    assert dumped["ignore_rooms"] == []


def test_ignore_rooms_defaults_empty():
    cfg = config_from_dict({})
    assert cfg.ignore_rooms == []


def test_parse_hotter_than_degrees():
    # ``when: hotter than 28°`` parses to temp_gt with degrees 28.0
    cfg = config_from_dict({
        "levels": ["normal", "urgent"],
        "rules": [{"room": "kitchen", "when": "hotter than 28°",
                   "level": "urgent"}],
    })
    rule = cfg.rules[0]
    assert rule.condition == "temp_gt"
    assert rule.degrees == 28.0
    assert rule.minutes is None
    # round-trip through dump emits the same string
    dumped = dump_config(cfg)
    assert dumped["rules"][0]["when"] == "hotter than 28°"
    # ``hotter than 28.5`` keeps 28.5 and is not rounded to 28
    cfg2 = config_from_dict({
        "levels": ["normal", "urgent"],
        "rules": [{"room": "kitchen", "when": "hotter than 28.5",
                   "level": "urgent"}],
    })
    assert cfg2.rules[0].degrees == 28.5
    assert dump_config(cfg2)["rules"][0]["when"] == "hotter than 28.5°"


def test_sensor_with_legacy_room_key_still_loads(tmp_path):
    # a config still carrying the legacy per-sensor `room:` key loads fine;
    # the key is ignored (rooms are discovered from HA)
    path = tmp_path / "legacy.yaml"
    path.write_text(
        "rooms:\n"
        "  bedroom: { name: Bedroom }\n"
        "sensors:\n"
        "  - entity: binary_sensor.presence_kitchen\n"
        "    room: kitchen\n",
        encoding="utf-8",
    )
    cfg = load_config(path)
    assert cfg.sensors[0].entity_id == "binary_sensor.presence_kitchen"
    assert not hasattr(cfg, "rooms")
    assert not hasattr(cfg.sensors[0], "room")
