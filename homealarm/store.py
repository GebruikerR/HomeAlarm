"""SQLite persistence for the home alarm daemon.

Owns three tables:
- events: chronological room/zone timeline entries.
- alarms: alarm log with pause state and clear timestamp.
- meta:   key/value store, currently holding config_version.

Timestamps are ISO-8601 strings; timeline(day) filters by the date prefix,
which keeps ordering and day filtering exact without timezone math.
"""

import sqlite3
from dataclasses import dataclass

_SCHEMA = """
CREATE TABLE IF NOT EXISTS events (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    ts   TEXT NOT NULL,
    room TEXT NOT NULL,
    zone TEXT,
    kind TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alarms (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    ts         TEXT NOT NULL,
    room       TEXT NOT NULL,
    rule       TEXT NOT NULL,
    level      TEXT NOT NULL,
    paused     INTEGER NOT NULL DEFAULT 0,
    cleared_ts TEXT
);
CREATE TABLE IF NOT EXISTS meta (
    key   TEXT PRIMARY KEY,
    value INTEGER NOT NULL
);
"""


@dataclass(frozen=True)
class Event:
    ts: str
    room: str
    zone: str | None
    kind: str


@dataclass(frozen=True)
class Alarm:
    id: int
    ts: str
    room: str
    rule: str
    level: str
    paused: bool
    cleared_ts: str | None


class Store:
    def __init__(self, path):
        # check_same_thread=False: the daemon loop and the HTTP API thread
        # share one connection; writes are small and serialized by SQLite.
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.executescript(_SCHEMA)

    def add_event(self, ts, room, zone, kind):
        self._conn.execute(
            "INSERT INTO events (ts, room, zone, kind) VALUES (?, ?, ?, ?)",
            (ts, room, zone, kind),
        )
        self._conn.commit()

    def add_alarm(self, ts, room, rule, level):
        cur = self._conn.execute(
            "INSERT INTO alarms (ts, room, rule, level) VALUES (?, ?, ?, ?)",
            (ts, room, rule, level),
        )
        self._conn.commit()
        return cur.lastrowid

    def clear_alarm(self, ts, id):
        self._conn.execute(
            "UPDATE alarms SET cleared_ts = ? WHERE id = ?", (ts, id)
        )
        self._conn.commit()

    def set_alarm_paused(self, id, paused):
        self._conn.execute(
            "UPDATE alarms SET paused = ? WHERE id = ?", (int(paused), id)
        )
        self._conn.commit()

    def timeline(self, day):
        rows = self._conn.execute(
            "SELECT ts, room, zone, kind FROM events "
            "WHERE ts LIKE ? ORDER BY ts, id",
            (day + "%",),
        ).fetchall()
        return [Event(ts=ts, room=room, zone=zone, kind=kind)
                for ts, room, zone, kind in rows]

    def alarms(self):
        rows = self._conn.execute(
            "SELECT id, ts, room, rule, level, paused, cleared_ts "
            "FROM alarms ORDER BY id"
        ).fetchall()
        return [Alarm(id=id, ts=ts, room=room, rule=rule, level=level,
                      paused=bool(paused), cleared_ts=cleared_ts)
                for id, ts, room, rule, level, paused, cleared_ts in rows]

    def config_version(self):
        row = self._conn.execute(
            "SELECT value FROM meta WHERE key = 'config_version'"
        ).fetchone()
        return row[0] if row else 1

    def bump_config_version(self):
        version = self.config_version() + 1
        self._conn.execute(
            "INSERT INTO meta (key, value) VALUES ('config_version', ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (version,),
        )
        self._conn.commit()
        return version