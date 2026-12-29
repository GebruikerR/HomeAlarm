"""Notifier abstraction for the home alarm daemon.

Rules and the main loop only ever talk to the `Notifier` protocol, so any
messaging platform can be added later without touching rule logic. The
platform registry maps a recipient's `via` platform name (from the config's
notify section) to a notifier instance; the platform senders themselves are
thin and would call the HA notify services / HTTP at deploy time.
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable

from homealarm.config import Config


@runtime_checkable
class Notifier(Protocol):
    def send(self, text: str) -> None: ...


class RecordingNotifier:
    """Test double: records every message instead of sending it."""

    def __init__(self) -> None:
        self.sent: list[str] = []

    def send(self, text: str) -> None:
        self.sent.append(text)


def dispatch(notifiers: list[Notifier], text: str) -> None:
    """Send `text` to every notifier in the list."""
    for notifier in notifiers:
        notifier.send(text)


class _PlatformSender:
    """Base for the thin platform senders.

    The real transport (HA notify service / HTTP) is wired at deploy time;
    `send` raises until then so a misconfigured platform fails loudly.
    """

    platform: str

    def __init__(self, target: str) -> None:
        self.target = target

    def send(self, text: str) -> None:
        raise NotImplementedError(
            f"{self.platform} sender for {self.target!r} is wired at deploy time"
        )


class TelegramNotifier(_PlatformSender):
    platform = "telegram"


class TelegramBotNotifier(_PlatformSender):
    platform = "telegram_bot"


class NotifyNotifier(_PlatformSender):
    """HA notify service sender."""

    platform = "notify"


class EmailNotifier(_PlatformSender):
    platform = "email"


class PushoverNotifier(_PlatformSender):
    platform = "pushover"


PLATFORMS: dict[str, type[_PlatformSender]] = {
    cls.platform: cls
    for cls in (
        TelegramNotifier,
        TelegramBotNotifier,
        NotifyNotifier,
        EmailNotifier,
        PushoverNotifier,
    )
}


def build_notifiers(config: Config) -> list[Notifier]:
    """Resolve one notifier per configured recipient via its `via` platform."""
    notifiers: list[Notifier] = []
    for recipient in config.recipients:
        via = recipient["via"]
        cls = PLATFORMS.get(via)
        if cls is None:
            raise ValueError(
                f"unknown notifier platform {via!r} for recipient "
                f"{recipient['name']!r}; known platforms: {sorted(PLATFORMS)}"
            )
        notifiers.append(cls(target=recipient["name"]))
    return notifiers