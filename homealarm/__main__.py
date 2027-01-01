"""Main loop for the home alarm daemon.

Wires one poll cycle: HA state read -> presence tracker -> multi-person
detector -> rule engine -> fire-once bookkeeping -> SQLite store -> notifier
dispatch -> HA write-back -> API server state push.

Fire-once semantics: a trip fires one notification the first time it is
seen; while it keeps tripping it is not re-notified; when `resolve` says the
condition no longer holds the alarm is cleared silently (no second
notification); a re-trip after clear fires again.

Pause semantics: while the detector is paused, non-persistent trips are
recorded but not notified and open alarms carry the paused tag; persistent
rules keep firing. When multi-person ends, timers reset and paused trips do
not become newly open (no re-notify on resume).

Config reload: after a POST /config the API server swaps its config object;
the loop adopts the server's config each poll and rebuilds tracker, detector,
rule engine, and notifiers, so new rooms/rules/sensors take effect without a
restart.

Discovery: rooms come from HA's area/entity registries (`discover`), read at
startup, every DISCOVERY_INTERVAL seconds, and on config reload; the last
good `Discovery` is cached and a failed refresh keeps the last known rooms
so the dashboard does not blank out.

Runtime configuration: HA credentials come from HA_BASE_URL and HA_TOKEN
environment variables (see .env for live runs); the API bearer token from
HOMEALARM_API_TOKEN (default "homealarm"); the poll interval from
HOMEALARM_POLL_INTERVAL seconds (default 15). The config path defaults to
/config/homealarm.yaml, the HA add-on's data directory; override with
--config or HOMEALARM_CONFIG. The SQLite database defaults to
homealarm.db next to the config file.
"""

from __future__ import annotations

import argparse
import logging
import os
import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

import yaml

from homealarm.api import ApiServer, serve
from homealarm.config import (
    Config, Room, config_from_dict, dump_config, load_config,
)
from homealarm.discovery import (
    Discovery, adopt_presence_sensors, discover, resolve_rooms,
)
from homealarm.ha import DEFAULT_HA_CANDIDATES, HAClient, resolve_base_url
from homealarm.multiperson import MultiPersonDetector
from homealarm.notify import Notifier, build_notifiers
from homealarm.rules import RuleEngine, Trip
from homealarm.state import Environment, PresenceTracker, derive_environment
from homealarm.store import Store

log = logging.getLogger("homealarm")

DEFAULT_CONFIG_PATH = Path("/config/homealarm.yaml")
DEFAULT_API_TOKEN = "homealarm"
DEFAULT_POLL_INTERVAL = 15.0
# seconds between HA registry discovery refreshes
DISCOVERY_INTERVAL = 300

# the multi-person alarm is not a room rule; it gets its own open-alarms key
MULTI_ROOM = "multi_person"
_MULTI_KEY = (MULTI_ROOM, "multi_person", None, None)


@dataclass
class _OpenAlarm:
    alarm_id: int
    trip: Trip | None
    paused: bool


def _trip_key(trip: Trip) -> tuple:
    """Stable fire-once identity for a trip: room plus rule definition."""
    rule = trip.rule
    return (trip.room, rule.condition, rule.time, rule.minutes, rule.degrees)


def _trip_text(trip: Trip) -> str:
    rule = trip.rule
    if rule.condition == "in_room_after":
        detail = f"in room after {rule.time}"
    elif rule.condition == "dwell_gt":
        detail = f"present longer than {rule.minutes} minutes"
    elif rule.condition == "present_still_gt":
        detail = f"still present longer than {rule.minutes} minutes"
    else:
        detail = f"hotter than {rule.degrees:g}°"
    return f"homealarm: {trip.room} {detail} ({trip.level})"


def _dispatch(notifiers: list[Notifier], text: str) -> None:
    """Send `text` to every notifier; log-and-continue on sender failure.

    Controller ruling: one failing sender must not stop the loop or skip the
    others, so each send is guarded here instead of using notify.dispatch.
    """
    for notifier in notifiers:
        try:
            notifier.send(text)
        except Exception:
            log.exception("notifier %r failed to send", notifier)


class AlarmDaemon:
    """One poll cycle of the daemon; `poll` is driven by tests with a fake
    clock and HA double, `run` loops it forever for the live process."""

    def __init__(
        self,
        config: Config,
        ha: HAClient,
        store: Store,
        notifiers: list[Notifier],
        now=datetime.now,
        api: ApiServer | None = None,
        discover_fn=discover,
    ):
        self.config = config
        self.ha = ha
        self.store = store
        self.notifiers = notifiers
        self._now = now
        self.api = api
        self._discover_fn = discover_fn
        self.tracker = PresenceTracker(config)
        self.detector = MultiPersonDetector(config)
        self.engine = RuleEngine(config)
        # open-alarms bookkeeping: trip key -> alarm row
        self.open_alarms: dict[tuple, _OpenAlarm] = {}
        self._last_room: str | None = None
        # discovery state: last good discovery and the resolved rooms
        self._discovery: Discovery | None = None
        self.rooms: dict[str, Room] = {}
        self.sensor_room: dict[str, str] = {}
        # unassigned sensors already logged once (spec: logged once)
        self._unassigned_logged: set[str] = set()
        self._next_discovery = (
            self._now() + timedelta(seconds=DISCOVERY_INTERVAL)
        )
        if self.api is not None:
            self.api.rooms = self.rooms
            # The API serves the daemon's live tracker; share it so /state
            # reflects the same snapshot the daemon writes back to HA.
            self.api.tracker = self.tracker
        self._refresh_discovery()

    def poll(self, now: datetime | None = None) -> None:
        """Run one poll cycle; `now` overrides the clock (tests)."""
        now = now if now is not None else self._now()
        ts = now.isoformat()
        self._maybe_reload_config()
        if now >= self._next_discovery:
            self._refresh_discovery()
            self._next_discovery = now + timedelta(seconds=DISCOVERY_INTERVAL)
        raw = self.ha.get_all_states()
        # presence booleans for the configured sensor ids, derived from the
        # single full-state fetch instead of a second round trip
        states = {
            sensor.entity_id: any(
                item.get("entity_id") == sensor.entity_id
                and str(item.get("state")).lower() == "on"
                for item in raw
            )
            for sensor in self.config.sensors
        }
        # Climate readings map through the area registry (any entity with an
        # area in a non-ignored room), not just the configured presence
        # sensors — temperature/humidity/lux sensors are not presence sensors.
        area_map = (
            {
                entity_id: area_id
                for entity_id, area_id in self._discovery.sensor_area.items()
                if area_id in self.rooms
            }
            if self._discovery is not None
            else {}
        )
        env = derive_environment(raw, area_map)
        snapshot = self.tracker.update(states, now, environment=env)
        multi_person = self.detector.update(snapshot, now)
        trips = self.engine.evaluate(snapshot, now)
        self._record_room_changes(snapshot, ts)
        for trip in trips:
            self._apply_trip(trip, ts)
        self._resolve_trips(snapshot, now, ts)
        self._apply_multi_alarm(now, ts)
        # Push to the API before the write-back: if HA dies between the
        # state read and the write-back, /state must still reflect this
        # cycle's detector value instead of going stale.
        if self.api is not None:
            self.api.multi_person = multi_person
            self.api.paused = self.detector.paused
        self.ha.write_back(
            snapshot,
            [entry.trip for entry in self.open_alarms.values()
             if entry.trip is not None],
            multi_person=self.detector.paused,
        )

    def run(self, poll_interval: float = DEFAULT_POLL_INTERVAL) -> None:
        while True:
            try:
                self.poll()
            except Exception:
                log.exception("poll failed against %s; continuing",
                              self.ha.base_url)
            time.sleep(poll_interval)

    # --- internals ---

    def _maybe_reload_config(self) -> None:
        """Adopt the API server's config after a POST /config swap."""
        if self.api is not None and self.api.config is not self.config:
            self._adopt_config(self.api.config)

    def _adopt_config(self, config: Config) -> None:
        self.config = config
        self.tracker = PresenceTracker(config)
        self.detector = MultiPersonDetector(config)
        self.engine = RuleEngine(config)
        try:
            self.notifiers = build_notifiers(config)
        except ValueError:
            log.warning("notifier rebuild failed; keeping previous",
                        exc_info=True)
        if self.api is not None:
            self.api.tracker = self.tracker
        self._refresh_discovery()

    def _refresh_discovery(self) -> None:
        """Re-read HA's registries; on failure keep the last known rooms."""
        try:
            discovery = self._discover_fn(
                getattr(self.ha, "_base_url", ""),
                getattr(self.ha, "_token", ""),
            )
        except Exception:
            log.warning("discovery failed; keeping last known rooms",
                        exc_info=True)
            return
        rooms, sensor_room = resolve_rooms(self.config, discovery)
        self._discovery = discovery
        self.rooms = rooms
        self.sensor_room = sensor_room
        self.tracker.rebind(sensor_room)
        if self.api is not None:
            self.api.rooms = rooms
            self.api.sensor_room = sensor_room
        self._log_unassigned_sensors()

    def _log_unassigned_sensors(self) -> None:
        """Log each configured sensor with no HA area once.

        The spec (ha-rooms design, "Unassigned sensors") says such a sensor
        is still polled but has no room and is logged once; discovery itself
        skips it silently, so the one-time log lives here.
        """
        discovery = self._discovery
        if discovery is None:
            return
        for sensor in self.config.sensors:
            if sensor.entity_id in self._unassigned_logged:
                continue
            if discovery.sensor_area.get(sensor.entity_id):
                continue
            self._unassigned_logged.add(sensor.entity_id)
            log.info("sensor %s has no HA area; polled without a room",
                     sensor.entity_id)

    def _record_room_changes(self, snapshot, ts: str) -> None:
        previous, current = self._last_room, snapshot.current_room
        if previous != current:
            if previous is not None:
                self.store.add_event(ts, previous, None, "leave")
            if current is not None:
                self.store.add_event(ts, current, None, "enter")
            self._last_room = current

    def _apply_trip(self, trip: Trip, ts: str) -> None:
        key = _trip_key(trip)
        entry = self.open_alarms.get(key)
        if entry is not None:
            # already open: fire-once, only keep the paused tag in sync
            self._sync_paused(entry)
            return
        paused = self.detector.paused and not trip.persistent
        alarm_id = self.store.add_alarm(
            ts, trip.room, trip.rule.condition, trip.level
        )
        if paused:
            self.store.set_alarm_paused(alarm_id, True)
        else:
            _dispatch(self.notifiers, _trip_text(trip))
        self.open_alarms[key] = _OpenAlarm(alarm_id, trip, paused)

    def _sync_paused(self, entry: _OpenAlarm) -> None:
        desired = self.detector.paused and not entry.trip.persistent
        if desired != entry.paused:
            self.store.set_alarm_paused(entry.alarm_id, desired)
            entry.paused = desired

    def _resolve_trips(self, snapshot, now: datetime, ts: str) -> None:
        for key in list(self.open_alarms):
            entry = self.open_alarms[key]
            if entry.trip is not None and self.engine.resolve(
                entry.trip, snapshot, now
            ):
                self.store.clear_alarm(ts, entry.alarm_id)
                del self.open_alarms[key]

    def _apply_multi_alarm(self, now: datetime, ts: str) -> None:
        due = self.detector.alarm_due(now)
        entry = self.open_alarms.get(_MULTI_KEY)
        if due and entry is None:
            level = self.config.levels[0] if self.config.levels else "normal"
            alarm_id = self.store.add_alarm(
                ts, MULTI_ROOM, "multi_person", level
            )
            _dispatch(self.notifiers, "homealarm: multiple people home")
            self.open_alarms[_MULTI_KEY] = _OpenAlarm(alarm_id, None, False)
        elif not due and entry is not None:
            self.store.clear_alarm(ts, entry.alarm_id)
            del self.open_alarms[_MULTI_KEY]


def _parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        prog="python -m homealarm",
        description="Home alarm daemon: presence tracking, rules, "
                    "notifications, and the HTTP API.",
    )
    parser.add_argument(
        "--config", default=None,
        help="config path (default $HOMEALARM_CONFIG or "
             f"{DEFAULT_CONFIG_PATH})",
    )
    parser.add_argument("--host", default="0.0.0.0")
    parser.add_argument("--port", type=int, default=8300)
    parser.add_argument("--db", default=None,
                        help="SQLite path (default: homealarm.db next to "
                             "the config file)")
    parser.add_argument(
        "--poll-interval", type=float,
        default=float(os.environ.get("HOMEALARM_POLL_INTERVAL",
                                     DEFAULT_POLL_INTERVAL)),
    )
    parser.add_argument(
        "--ui-dir", dest="ui_dir", default=None,
        help="Path to React app build directory (ui/dist). If omitted, auto-detected from current working directory."
    )
    return parser.parse_args(argv)


def _load_dotenv(path: str = ".env") -> None:
    """Load KEY=VALUE lines from .env without overriding real env vars."""
    file = Path(path)
    if not file.is_file():
        return
    for line in file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip("'\""))


def _seed_default_config(config_path: Path) -> None:
    """Write a valid default config on first run so the daemon can start."""
    default = config_from_dict({"levels": ["normal", "urgent"]})
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(
        yaml.safe_dump(dump_config(default), sort_keys=False), encoding="utf-8"
    )
    log.info("no config at %s; wrote a default config", config_path)


def adopt_sensors_at_startup(config_path: Path, config: Config,
                             ha_base: str, ha_token: str,
                             first_boot: bool = False) -> Config:
    """Adopt discovered presence sensors when the config has none.

    First boot with an empty config would otherwise show every room tile as
    "no sensor"; here discovery fills the sensors in memory. The adopted
    sensors are persisted to `config_path` only on a true first boot
    (`first_boot=True`, i.e. the daemon seeded the file this run): an app
    update must never change the config of an existing install, so an
    existing file is never rewritten by startup. Returns the config
    unchanged when sensors are already configured or discovery finds
    nothing to adopt or fails.
    """
    if config.sensors:
        return config
    try:
        discovery = discover(ha_base, ha_token)
    except Exception:
        log.warning("first-boot discovery failed; starting without sensors",
                    exc_info=True)
        return config
    adopted = adopt_presence_sensors(config, discovery)
    if adopted is None:
        return config
    if first_boot:
        config_path.parent.mkdir(parents=True, exist_ok=True)
        config_path.write_text(
            yaml.safe_dump(dump_config(adopted), sort_keys=False),
            encoding="utf-8")
        log.info("adopted %d presence sensors from discovery",
                 len(adopted.sensors))
    else:
        log.info("adopted %d presence sensors from discovery in memory; "
                 "leaving %s untouched", len(adopted.sensors), config_path)
    return adopted


def main(argv: list[str] | None = None) -> int:
    logging.basicConfig(
        level=logging.INFO, format="%(asctime)s %(name)s %(message)s"
    )
    args = _parse_args(argv)
    _load_dotenv()
    config_path = Path(
        args.config
        or os.environ.get("HOMEALARM_CONFIG")
        or DEFAULT_CONFIG_PATH
    )
    # True first boot: the file does not exist yet, so the daemon seeds it
    # below and adoption may persist. Any existing file (an update of a
    # running install) must never be rewritten by startup.
    first_boot = not config_path.exists()
    if first_boot:
        _seed_default_config(config_path)
    config = load_config(config_path)
    ha_token = os.environ.get("HA_TOKEN", "")
    preferred = os.environ.get("HA_BASE_URL") or None
    ha_base = resolve_base_url(ha_token, preferred)
    if ha_base is None:
        ha_base = preferred or DEFAULT_HA_CANDIDATES[0]
        log.warning("no HA base URL answered; falling back to %s", ha_base)
    else:
        log.info("HA base URL resolved to %s", ha_base)
    config = adopt_sensors_at_startup(config_path, config, ha_base, ha_token,
                                      first_boot=first_boot)
    ha = HAClient(ha_base, ha_token)
    store = Store(
        Path(args.db) if args.db else config_path.parent / "homealarm.db"
    )
    notifiers = build_notifiers(config)
    tracker = PresenceTracker(config)
    card_dir = Path(__file__).resolve().parent.parent / "card"
    api = serve(
        args.host, args.port,
        os.environ.get("HOMEALARM_API_TOKEN", DEFAULT_API_TOKEN),
        store, config, tracker,
        config_path=config_path, ha=ha, card_dir=card_dir, ui_dir=args.ui_dir,
    )
    daemon = AlarmDaemon(config, ha, store, notifiers, api=api)
    # Re-resolve rooms the instant a POST /config swaps the config so the
    # editor's post-save refetch (and any reload) sees the new ignore_rooms.
    daemon.api.on_config_swap = daemon._adopt_config
    log.info("homealarm daemon serving %s:%s with config %s",
             args.host, args.port, config_path)
    daemon.run(args.poll_interval)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())