"""Compatibility guardrails for the config format.

There is at least one working install in the field; an app update must
never break its config. These tests pin the on-disk format of an
installed config so that any future change to the schema, the loader, or
the writer has to update them deliberately:

1. an installed-format config loads without error (the golden fixture
   below mirrors a real install: comments, `attention` level, hand
   written rules);
2. load -> dump -> load is stable (the editor's write-back does not
   drift or lose data);
3. unknown keys are ignored on load, so configs written by other (or
   future) versions never hard-fail the daemon at startup.

Policy for future versions (see docs/operations.md, "Config
compatibility"): schema changes are additive only — new fields must be
optional with defaults, renames need a load-time alias, and validation
must never reject a config that loaded in an older version.
"""

from homealarm.config import config_from_dict, dump_config, load_config

# A faithful copy of the config format a field install carries (same
# shape as the repo-root homealarm.yaml): hand-written comments, the
# optional `attention` level, discovered-area rule rooms, and no
# zones/count_people on the FP2 sensors. Do not "tidy" this fixture:
# changing it means changing the format an install ships with.
INSTALLED_CONFIG = """\
# First-test config for the live HAOS laptop.
# Sensors are the presence binary sensors; rooms are discovered from HA areas,
# so rule `room:` values are the real area ids (living_room, kitchen,
# bathroom, hallway).

sensors:
  - entity: binary_sensor.woonkamer_presence_sensor_fp2_163f_presence
  - entity: binary_sensor.precensekeuken_presence

ignore_rooms: []

levels: [normal, urgent, attention]

rules:
  - room: living_room
    when: after 09:30
    level: urgent
  - room: kitchen
    when: longer than 60m
    level: urgent
  - room: bathroom
    when: longer than 60m
    level: attention

multi_person:
  confirm: 5m
  back_to_single: 10m

notify:
  recipients: []
"""


def test_installed_config_format_loads(tmp_path):
    # an update must keep loading the config an existing install ships with
    path = tmp_path / "homealarm.yaml"
    path.write_text(INSTALLED_CONFIG, encoding="utf-8")
    cfg = load_config(path)

    assert [s.entity_id for s in cfg.sensors] == [
        "binary_sensor.woonkamer_presence_sensor_fp2_163f_presence",
        "binary_sensor.precensekeuken_presence",
    ]
    # `attention` stays a valid level: a094bba dropped it from the default
    # template only, hand-written configs keep it
    assert cfg.levels == ["normal", "urgent", "attention"]
    assert len(cfg.rules) == 3
    assert cfg.rules[2].severity == "attention"
    assert cfg.rules[0].condition == "in_room_after"
    assert cfg.rules[1].condition == "dwell_gt"
    assert cfg.multiperson.confirm_minutes == 5
    assert cfg.multiperson.single_confirm_minutes == 10
    assert cfg.recipients == []
    assert cfg.ignore_rooms == []


def test_installed_config_round_trip_is_stable(tmp_path):
    # load -> dump -> load -> dump must be idempotent: the daemon and the
    # editor write the whole file back, and the format must not drift or
    # lose install data on every write
    path = tmp_path / "homealarm.yaml"
    path.write_text(INSTALLED_CONFIG, encoding="utf-8")
    first_dump = dump_config(load_config(path))

    again_path = tmp_path / "again.yaml"
    import yaml
    again_path.write_text(yaml.safe_dump(first_dump, sort_keys=False),
                          encoding="utf-8")
    second_dump = dump_config(load_config(again_path))

    assert second_dump == first_dump


def test_unknown_top_level_keys_are_ignored():
    # configs carrying keys this version does not know (written by hand or
    # by a newer version) must still load: the daemon never hard-fails on
    # startup because of an unfamiliar key
    cfg = config_from_dict({
        "levels": ["normal"],
        "ha_url": "http://homeassistant:8123",  # not part of the schema
        "some_future_key": {"nested": True},
    })
    assert cfg.levels == ["normal"]