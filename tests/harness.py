"""Resilience test harness: a fake HA that can fail on demand, a controllable
clock, and helpers that drive the real daemon loop the way run() does.

The bug class these tests catch (seen in the HA add-on logs): HA becomes
unreachable or unstable at runtime — connection refused, HTTP 500, malformed
payloads, or a restart between the state read and the write-back. The daemon
must degrade gracefully (keep the last known state, fire-once without
duplicate notifications, one log line per failed cycle) and recover when HA
comes back.

Usage:

    from harness import make_env, guarded_poll, poll_cycles, start_loop

    env = make_env(tmp_path, CONFIG_YAML)
    env.ha.down()
    guarded_poll(env.daemon, now)   # fails, logs, loop would continue
"""

from __future__ import annotations

import logging
import threading
import time
import urllib.error
from dataclasses import dataclass
from datetime import datetime, timedelta

from homealarm.__main__ import AlarmDaemon
from homealarm.api import serve
from homealarm.config import load_config
from homealarm.discovery import Area, Discovery
from homealarm.ha import MULTI_ENTITY, SUMMARY_ENTITY
from homealarm.notify import RecordingNotifier
from homealarm.store import Store

BEDROOM = "binary_sensor.fp2_bedroom"
BATHROOM = "binary_sensor.fp2_bathroom"


class StopLoop(BaseException):
    """Raised by FlakyHA to end a run() loop from inside its thread.

    run() only catches Exception, so this unwinds the loop without being
    logged as a poll failure.
    """


class FlakyHA:
    """FakeHA drop-in with injectable failures.

    Modes (default "up"):
      down      -> calls raise URLError(ConnectionRefused), like a stopped HA
      broken    -> calls raise HTTPError 500
      malformed -> get_states raises ValueError, like an invalid JSON body

    One-shot knobs: fail_write_back_next, fail_get_states_next.
    Counters: get_states_calls, write_back_calls. stop_after_get_states ends
    a run() loop via StopLoop once that many get_states calls have happened.
    """

    def __init__(self):
        self._states: dict[str, bool] = {}
        self.posted: dict[str, dict] = {}
        self.base_url = "http://flaky-ha"
        self.mode = "up"
        self.fail_write_back_next = False
        self.fail_get_states_next = False
        self.get_states_calls = 0
        self.write_back_calls = 0
        self.stop_after_get_states: int | None = None

    # --- failure control ---

    def up(self) -> None:
        self.mode = "up"

    def down(self) -> None:
        self.mode = "down"

    def _fail(self) -> None:
        if self.mode == "down":
            raise urllib.error.URLError(
                ConnectionRefusedError(111, "Connection refused"))
        if self.mode == "broken":
            raise urllib.error.HTTPError(
                "http://ha/api/states", 500, "Internal Server Error",
                None, None)
        raise ValueError("malformed JSON from HA")

    # --- HAClient surface ---

    def set_state(self, entity_id: str, state: str) -> None:
        self._states[entity_id] = state == "on"

    def get_all_states(self) -> list[dict]:
        self.get_states_calls += 1
        if (self.stop_after_get_states is not None
                and self.get_states_calls >= self.stop_after_get_states):
            raise StopLoop()
        if self.fail_get_states_next:
            self.fail_get_states_next = False
            self._fail()
        if self.mode != "up":
            self._fail()
        return [
            {"entity_id": entity_id,
             "state": "on" if state else "off"}
            for entity_id, state in self._states.items()
        ]

    def get_states(self, entity_ids) -> dict[str, bool]:
        self.get_states_calls += 1
        if (self.stop_after_get_states is not None
                and self.get_states_calls >= self.stop_after_get_states):
            raise StopLoop()
        if self.fail_get_states_next:
            self.fail_get_states_next = False
            self._fail()
        if self.mode != "up":
            self._fail()
        return {
            entity_id: self._states.get(entity_id, False)
            for entity_id in entity_ids
        }

    def get_entities(self) -> list[str]:
        if self.mode != "up":
            self._fail()
        return list(self._states)

    def write_back(self, snapshot, alarms, multi_person: bool) -> None:
        self.write_back_calls += 1
        if self.fail_write_back_next:
            self.fail_write_back_next = False
            self._fail()
        if self.mode != "up":
            self._fail()
        self.posted[SUMMARY_ENTITY] = {
            "state": "ok",
            "attributes": {
                "current_room": snapshot.current_room,
                "occupied_rooms": sorted(snapshot.occupied_rooms),
                "multi_person": multi_person,
                "alarms": [
                    {"room": trip.room, "level": trip.level}
                    for trip in alarms
                ],
            },
        }
        self.posted[MULTI_ENTITY] = {
            "state": "on" if multi_person else "off",
            "attributes": {},
        }


class Clock:
    """Controllable datetime callable for AlarmDaemon's now= hook."""

    def __init__(self, start: datetime):
        self.now_value = start

    def __call__(self) -> datetime:
        return self.now_value

    def advance(self, **kwargs) -> datetime:
        self.now_value += timedelta(**kwargs)
        return self.now_value


def default_discovery(base: str, token: str) -> Discovery:
    """discover_fn double: HA reports bedroom/bathroom/kitchen areas."""
    return Discovery(
        rooms={"bedroom": Area("bedroom", "Bedroom"),
               "bathroom": Area("bathroom", "Bathroom"),
               "kitchen": Area("kitchen", "Kitchen")},
        sensor_area={BEDROOM: "bedroom", BATHROOM: "bathroom",
                     "binary_sensor.fp2_kitchen": "kitchen"},
    )


@dataclass
class ResilienceEnv:
    daemon: object
    ha: FlakyHA
    store: Store
    notifier: RecordingNotifier
    server: object
    clock: Clock


def make_env(tmp_path, config_yaml: str, discover_fn=None,
             start: datetime = datetime(2026, 12, 29, 9, 0)) -> ResilienceEnv:
    """Build config + store + FlakyHA + daemon + API server, wired like the
    live process (the API shares the daemon's tracker)."""
    config_path = tmp_path / "config.yaml"
    config_path.write_text(config_yaml, encoding="utf-8")
    config = load_config(config_path)
    store = Store(tmp_path / "homealarm.db")
    ha = FlakyHA()
    notifier = RecordingNotifier()
    clock = Clock(start)
    server = serve("127.0.0.1", 0, "tok", store, config, None,
                   config_path=config_path)
    daemon = AlarmDaemon(config, ha, store, [notifier], now=clock,
                         api=server,
                         discover_fn=discover_fn or default_discovery)
    server.tracker = daemon.tracker
    return ResilienceEnv(daemon=daemon, ha=ha, store=store,
                         notifier=notifier, server=server, clock=clock)


def guarded_poll(daemon, now) -> bool:
    """One poll cycle guarded exactly like AlarmDaemon.run(): a failure is
    logged on the "homealarm" logger and swallowed so the loop continues.
    Returns True when the cycle completed."""
    try:
        daemon.poll(now)
        return True
    except StopLoop:
        raise
    except Exception:
        logging.getLogger("homealarm").exception("poll failed; continuing")
        return False


def poll_cycles(env: ResilienceEnv, n: int, step_minutes: int = 5,
                guarded: bool = True) -> list[bool]:
    """Drive n poll cycles, advancing the clock step_minutes each time.
    Returns the per-cycle success flags."""
    results = []
    for _ in range(n):
        env.clock.advance(minutes=step_minutes)
        if guarded:
            results.append(guarded_poll(env.daemon, env.clock()))
        else:
            env.daemon.poll(env.clock())
            results.append(True)
    return results


def start_loop(daemon, poll_interval: float = 0.005):
    """Run the real daemon.run() in a background thread. Returns
    (thread, errors): errors collects anything that escapes run()."""
    errors: list[BaseException] = []

    def target():
        try:
            daemon.run(poll_interval=poll_interval)
        except BaseException as exc:  # StopLoop ends the loop on purpose
            errors.append(exc)

    thread = threading.Thread(target=target, daemon=True)
    thread.start()
    return thread, errors


def wait_until(predicate, timeout: float = 5.0, interval: float = 0.005):
    """Poll predicate until true or timeout; returns its truthy value."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(interval)
    raise AssertionError("condition not met within %.1fs" % timeout)


def get_state(server):
    """GET /state from the API server and return the parsed body."""
    import json
    import urllib.request

    url = f"http://127.0.0.1:{server.server_address[1]}/state"
    with urllib.request.urlopen(url, timeout=5) as response:
        return json.loads(response.read().decode())