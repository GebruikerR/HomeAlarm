from homealarm.store import Store


def test_add_and_read_timeline(tmp_path):
    store = Store(tmp_path / "homealarm.db")

    store.add_event("2026-12-29T09:00:00", "bedroom", "bed", "enter")
    store.add_event("2026-12-29T09:05:00", "bedroom", None, "zone")
    store.add_event("2026-12-29T09:10:00", "hall", None, "exit")
    # a different day must not leak into the queried day
    store.add_event("2026-12-28T23:59:00", "kitchen", None, "enter")

    events = store.timeline("2026-12-29")

    assert [(e.ts, e.room, e.zone, e.kind) for e in events] == [
        ("2026-12-29T09:00:00", "bedroom", "bed", "enter"),
        ("2026-12-29T09:05:00", "bedroom", None, "zone"),
        ("2026-12-29T09:10:00", "hall", None, "exit"),
    ]


def test_alarm_lifecycle(tmp_path):
    store = Store(tmp_path / "homealarm.db")

    alarm_id = store.add_alarm("2026-12-29T09:30:00", "bedroom", "in_room_after", "urgent")
    assert store.alarms()[0].id == alarm_id
    assert store.alarms()[0].room == "bedroom"
    assert store.alarms()[0].rule == "in_room_after"
    assert store.alarms()[0].level == "urgent"
    assert store.alarms()[0].paused is False
    assert store.alarms()[0].cleared_ts is None

    store.set_alarm_paused(alarm_id, True)
    paused = store.alarms()[0]
    assert paused.paused is True

    store.clear_alarm("2026-12-29T10:00:00", alarm_id)
    cleared = store.alarms()[0]
    assert cleared.paused is True
    assert cleared.cleared_ts == "2026-12-29T10:00:00"


def test_config_version(tmp_path):
    store = Store(tmp_path / "homealarm.db")

    assert store.config_version() == 1
    assert store.bump_config_version() == 2
    assert store.config_version() == 2