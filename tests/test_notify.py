import pytest

from homealarm.config import Config, MultiPersonConfig, Room, Sensor
from homealarm.notify import (
    Notifier,
    RecordingNotifier,
    build_notifiers,
    dispatch,
)


def _config(recipients: list[dict]) -> Config:
    return Config(
        rooms={"bedroom": Room(id="bedroom", name="Bedroom")},
        sensors=[Sensor(entity_id="binary_sensor.fp2_bedroom", room="bedroom")],
        rules=[],
        levels=["urgent"],
        multiperson=MultiPersonConfig(
            confirm_minutes=5, single_confirm_minutes=10
        ),
        notifiers=[],
        recipients=recipients,
    )


def test_dispatch_sends_to_all_recipients():
    a, b = RecordingNotifier(), RecordingNotifier()
    dispatch([a, b], "Bedroom: no motion since 09:30")

    assert a.sent == ["Bedroom: no motion since 09:30"]
    assert b.sent == ["Bedroom: no motion since 09:30"]


def test_recording_notifier_records_in_order():
    n = RecordingNotifier()
    assert isinstance(n, Notifier)
    n.send("first")
    n.send("second")
    assert n.sent == ["first", "second"]


def test_registry_resolves_every_platform():
    cfg = _config(
        [
            {"name": "Alice", "via": "telegram"},
            {"name": "Bob", "via": "telegram_bot"},
            {"name": "Cara", "via": "notify"},
            {"name": "Dan", "via": "email"},
            {"name": "Eve", "via": "pushover"},
        ]
    )
    notifiers = build_notifiers(cfg)
    assert [type(n).__name__ for n in notifiers] == [
        "TelegramNotifier",
        "TelegramBotNotifier",
        "NotifyNotifier",
        "EmailNotifier",
        "PushoverNotifier",
    ]
    assert all(isinstance(n, Notifier) for n in notifiers)
    assert [n.target for n in notifiers] == ["Alice", "Bob", "Cara", "Dan", "Eve"]


def test_registry_unknown_platform_raises():
    cfg = _config([{"name": "Alice", "via": "carrier-pigeon"}])
    with pytest.raises(ValueError, match="carrier-pigeon"):
        build_notifiers(cfg)


def test_dispatch_uses_registry_built_notifiers():
    cfg = _config([{"name": "Alice", "via": "telegram"}])
    notifiers = build_notifiers(cfg)
    # replace the real sender's send with a recorder to avoid network
    recorded: list[str] = []
    notifiers[0].send = recorded.append  # type: ignore[method-assign]
    dispatch(notifiers, "hall: front door open 10m")
    assert recorded == ["hall: front door open 10m"]