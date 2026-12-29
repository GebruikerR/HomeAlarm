"""Multi-person detection with debounce for the home alarm daemon.

A second person counts only after being detected continuously for
confirm_minutes, so a momentary sensor overlap must not flip multi-person.
After single_confirm_minutes of continuous single-person detection the
detector returns to single mode and resets all timers. Multi-person can
itself alarm by duration (alarm_after_minutes) and by night window
(alarm_hours).
"""

from __future__ import annotations

from datetime import datetime, timedelta

from homealarm.config import Config
from homealarm.state import Snapshot


class MultiPersonDetector:
    def __init__(self, config: Config):
        mp = config.multiperson
        self._confirm = timedelta(minutes=mp.confirm_minutes)
        self._single_confirm = timedelta(minutes=mp.single_confirm_minutes)
        self._alarm_after_minutes = mp.alarm_after_minutes
        self._alarm_hours = mp.alarm_hours
        self.paused = False
        # start of the current multi-person debounce window
        self._multi_since: datetime | None = None
        # when multi-person became active (after confirm), for duration alarms
        self._multi_active_since: datetime | None = None
        # start of the current single-person debounce window
        self._single_since: datetime | None = None

    def update(self, snapshot: Snapshot, now: datetime) -> bool:
        """Return the multi_person state after folding in this snapshot."""
        if self._raw_multi(snapshot):
            self._single_since = None
            if self._multi_since is None:
                self._multi_since = now
            if now - self._multi_since >= self._confirm:
                if self._multi_active_since is None:
                    self._multi_active_since = now
                self.paused = True
                return True
            # still inside the confirm window: state unchanged
            return self.paused

        # single-person signal: reset the multi timers, run the single window
        self._multi_since = None
        self._multi_active_since = None
        if self._single_since is None:
            self._single_since = now
        if now - self._single_since >= self._single_confirm:
            # return to single mode: reset all timers, unpause
            self._single_since = None
            self.paused = False
            return False
        return self.paused

    def alarm_due(self, now: datetime) -> bool:
        """True when a multi-person alarm is due: duration or night window."""
        if not self.paused:
            return False
        alarm_after = self._alarm_after_minutes
        if (
            alarm_after is not None
            and self._multi_active_since is not None
            and now - self._multi_active_since > timedelta(minutes=alarm_after)
        ):
            return True
        if self._alarm_hours is not None and _in_hours(
            now, self._alarm_hours[0], self._alarm_hours[1]
        ):
            return True
        return False

    def _raw_multi(self, snapshot: Snapshot) -> bool:
        if len(snapshot.occupied_rooms) >= 2:
            return True
        return any(count >= 2 for count in snapshot.target_counts.values())


def _in_hours(now: datetime, start: str, end: str) -> bool:
    """True when now is inside [start, end), crossing midnight when start > end."""
    start_minutes = _hhmm(start)
    end_minutes = _hhmm(end)
    now_minutes = now.hour * 60 + now.minute
    if start_minutes <= end_minutes:
        return start_minutes <= now_minutes < end_minutes
    return now_minutes >= start_minutes or now_minutes < end_minutes


def _hhmm(value: str) -> int:
    hour, minute = (int(part) for part in value.split(":"))
    return hour * 60 + minute