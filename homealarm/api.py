"""HTTP API for the home alarm daemon.

`serve` starts a threaded stdlib http.server and returns the running server.
Read endpoints (GET /state, /timeline, /config, /sensors) are open; write
endpoints (POST /rules, POST /config) require the bearer token and reject a
stale config_version with 409. The daemon is the single owner of config:
every write persists the whole config back to `config_path` (YAML) and bumps
the store's config_version; the daemon reloads its own config after a write.

The current snapshot comes from `tracker.last_snapshot`; the daemon pushes
`multi_person` and `paused` onto the server each loop from the detector.
POST /rules addresses a rule by room plus its 0-based index among that
room's rules; POST /config replaces the whole config in the friendly form.
Rooms are discovered from Home Assistant: the daemon assigns `api.rooms`
on each refresh, GET /config merges them into the config payload, and
writes persist the config without rooms.
"""

from __future__ import annotations

import hmac
import json
import os
import re
import threading
from pathlib import Path

import yaml
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from datetime import datetime
from urllib.parse import parse_qs, urlsplit

from homealarm.config import Room, Rule, config_from_dict, dump_config

_CONDITIONS = {"dwell_gt", "present_still_gt", "in_room_after", "temp_gt"}
_RULE_FIELDS = {"condition", "time", "minutes", "severity", "enabled",
                "persistent", "degrees"}

# The page the add-on's sidebar (HA ingress) opens: the full dashboard.
# It loads the real Lovelace card files the daemon serves at /card/ and
# renders both cards in place, same-origin, so no CORS and no build step.
# The daemon's API token is injected server-side so the cards can write
# (POST /rules, /config) without the user configuring it.
INDEX_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Home Alarm</title>
<style>
  :root {
    /* without this the UA keeps form controls and buttons on the light
       palette even when the OS is dark: black text on dark tiles */
    color-scheme: light dark;
    --card-background-color: #fff;
    --primary-text-color: #212121;
    --secondary-text-color: #616161;
    --divider-color: rgba(0, 0, 0, .12);
    --primary-color: #03a9f4;
    --error-color: #b00020;
  }
  body { font-family: system-ui, sans-serif; margin: 0; padding: 1rem;
         background: #fafafa; color: var(--primary-text-color); }
  /* HA ingress injects none of HA's CSS variables, so dark mode comes from
     the OS/browser preference instead. */
  @media (prefers-color-scheme: dark) {
    :root {
      --card-background-color: #1c1c1e;
      --primary-text-color: #e6e6e6;
      --secondary-text-color: #9e9e9e;
      --divider-color: rgba(255, 255, 255, .12);
      --error-color: #ff8a80;
    }
    body { background: #111; }
  }
  .page { max-width: 1200px; margin: 0 auto; }
  h1 { font-size: 1.2rem; margin: 0 0 .75rem; }
  .tabs { display: flex; gap: 8px; margin-bottom: 1rem; }
  .tabs button { font: inherit; font-size: 14px; font-weight: 600;
    border: none; background: transparent; color: var(--secondary-text-color);
    padding: 8px 14px; cursor: pointer; border-radius: 999px; }
  .tabs button.on { color: var(--primary-text-color);
    box-shadow: inset 0 -2px 0 var(--primary-color);
    background: var(--card-background-color); }
  homealarm-card, homealarm-config { display: block; }
</style>
</head>
<body>
<div class="page">
<h1>Home Alarm</h1>
<div class="tabs">
<button type="button" class="on" data-tab="dashboard">Dashboard</button>
<button type="button" data-tab="settings">Settings</button>
</div>
<section id="pane-dashboard"><homealarm-card></homealarm-card></section>
<section id="pane-settings" hidden><homealarm-config></homealarm-config></section>
</div>
<script type="module">
import "./card/homealarm-card.js";
import "./card/config-editor.js";
const token = "__API_TOKEN__";
// Under HA ingress the page lives at /<slug>/, so the cards must fetch
// relative to the page, not the site root.
const base = location.pathname.replace(/\/+$/, "");
document.querySelector("homealarm-card").setConfig({ token, api_base: base });
document.querySelector("homealarm-config").setConfig({ token, api_base: base });
for (const button of document.querySelectorAll("[data-tab]")) {
  button.addEventListener("click", () => {
    const name = button.dataset.tab;
    for (const other of document.querySelectorAll("[data-tab]")) {
      other.classList.toggle("on", other === button);
    }
    for (const pane of document.querySelectorAll("section[id^=pane-]")) {
      pane.hidden = pane.id !== "pane-" + name;
    }
  });
}
</script>
</body>
</html>
"""


class ApiServer(ThreadingHTTPServer):
    daemon_threads = True

    def __init__(self, host, port, token, store, config, tracker,
                 config_path=None, ha=None, card_dir=None, ui_dir=None):
        super().__init__((host, port), _ApiHandler)
        self.token = token
        self.store = store
        self.config = config
        self.tracker = tracker
        self.config_path = config_path
        self.ha = ha
        # directory served read-only at /card/ (the Lovelace card files)
        self.card_dir = Path(card_dir) if card_dir else None
        # directory served read-only at / (if index.html exists) and for assets
        self.ui_dir = Path(ui_dir) if ui_dir else None
        # discovered rooms (id -> Room); the daemon overwrites this on each
        # successful discovery refresh
        self.rooms: dict[str, Room] = {}
        # discovered sensor -> room area id map; the daemon overwrites this
        # on each successful discovery refresh
        self.sensor_room: dict[str, str] = {}
        # pushed by the daemon loop each iteration from the detector
        self.multi_person = False
        self.paused = False
        # set by the daemon to re-adopt + re-resolve rooms the instant a
        # POST /config swaps the config, so GET /config reflects the new
        # ignore_rooms without waiting for the next poll's discovery refresh
        self.on_config_swap = None

    def _resolve_safe(self, suffix: str) -> Path | None:
        """Return the safe, resolved path under ui_dir, or None if traversal attempted."""
        if not self.ui_dir:
            return None
        candidate = self.ui_dir / suffix.lstrip("/")
        resolved = candidate.resolve()
        if str(resolved).startswith(str(self.ui_dir.resolve()) + os.sep):
            return resolved
        return None

    # --- responses served to the handler ---

    def state(self) -> dict:
        snapshot = self.tracker.last_snapshot
        return {
            "current_room": snapshot.current_room if snapshot else None,
            "since": (
                snapshot.since.isoformat()
                if snapshot and snapshot.since is not None
                else None
            ),
            "room_last_seen": {
                room: ts.isoformat()
                for room, ts in (snapshot.room_last_seen.items()
                                 if snapshot else [])
            },
            "occupied_rooms": (
                sorted(snapshot.occupied_rooms) if snapshot else []
            ),
            "target_counts": (
                dict(snapshot.target_counts) if snapshot else {}
            ),
            "multi_person": self.multi_person,
            "paused": self.paused,
            "alarms": [
                {
                    "id": alarm.id,
                    "ts": alarm.ts,
                    "room": alarm.room,
                    "rule": alarm.rule,
                    "level": alarm.level,
                    "paused": alarm.paused,
                    "cleared_ts": alarm.cleared_ts,
                }
                for alarm in self.store.alarms()
                if alarm.cleared_ts is None
            ],
            "config_version": self.store.config_version(),
            "environment": (
                {
                    room: {
                        "temperature": env.temperature,
                        "humidity": env.humidity,
                        "lux": env.lux,
                    }
                    for room, env in (snapshot.room_env.items()
                                     if snapshot else {})
                }
                if snapshot
                else {}
            ),
            "avg_temperature": (
                snapshot.avg_temperature if snapshot else None
            ),
            "avg_humidity": snapshot.avg_humidity if snapshot else None,
        }

    def timeline(self, day: str) -> dict:
        events = [
            {"ts": event.ts, "room": event.room, "zone": event.zone,
             "kind": event.kind}
            for event in self.store.timeline(day)
        ]
        alarms = [
            {"ts": alarm.ts, "room": alarm.room, "rule": alarm.rule,
             "level": alarm.level, "paused": alarm.paused,
             "cleared_ts": alarm.cleared_ts, "kind": "alarm"}
            for alarm in self.store.alarms()
            if alarm.ts.startswith(day)
        ]
        merged = sorted(events + alarms, key=lambda item: item["ts"])
        return {"day": day, "events": merged}

    def config_payload(self) -> dict:
        dumped = dump_config(self.config)
        return {
            "config_version": self.store.config_version(),
            "config": {
                **dumped,
                # The card reads sensor->room from each sensor's `room`; the
                # config no longer declares it, so re-attach the discovered
                # room here (None when HA has no area for the sensor).
                "sensors": [
                    {**sensor, "room": self.sensor_room.get(sensor["entity"])}
                    for sensor in dumped["sensors"]
                ],
                "rooms": {
                    room_id: {"name": room.name}
                    for room_id, room in self.rooms.items()
                },
                "sensor_room": dict(self.sensor_room),
            },
        }

    def sensors(self) -> dict:
        if self.ha is not None:
            return {"entities": list(self.ha.get_entities())}
        return {"entities": [s.entity_id for s in self.config.sensors]}

    # --- writes ---

    def post_rules(self, body: dict) -> tuple[int, dict]:
        version = body.get("config_version")
        if version != self.store.config_version():
            return 409, {"error": "stale config_version",
                         "current": self.store.config_version()}
        room = body.get("room")
        index = body.get("rule")
        fields = body.get("fields")
        if not isinstance(room, str) or room not in self.rooms:
            return 400, {"error": f"unknown room {room!r}"}
        rules = [r for r in self.config.rules if r.room == room]
        if not isinstance(index, int) or not 0 <= index < len(rules):
            return 404, {"error": f"unknown rule index {index!r} for room "
                                  f"{room!r}"}
        if not isinstance(fields, dict):
            return 400, {"error": "fields must be an object"}
        unknown = set(fields) - _RULE_FIELDS
        if unknown:
            return 400, {"error": f"unknown rule fields {sorted(unknown)}"}
        rule = rules[index]
        try:
            _apply_fields(rule, fields, self.config.levels)
        except (ValueError, TypeError) as error:
            return 400, {"error": str(error)}
        self._persist_and_bump()
        return 200, {"config_version": self.store.config_version()}

    def post_config(self, body: dict) -> tuple[int, dict]:
        version = body.get("config_version")
        if version != self.store.config_version():
            return 409, {"error": "stale config_version",
                         "current": self.store.config_version()}
        raw = body.get("config")
        if not isinstance(raw, dict):
            return 400, {"error": "config must be an object"}
        try:
            new_config = config_from_dict(raw)
        except (ValueError, KeyError, TypeError) as error:
            return 400, {"error": str(error)}
        self.config = new_config
        self._persist_and_bump()
        if self.on_config_swap is not None:
            self.on_config_swap(self.config)
        return 200, {"config_version": self.store.config_version()}

    def _persist_and_bump(self) -> None:
        self.store.bump_config_version()
        if self.config_path is not None:
            # dump_config never emits rooms: they are discovered from HA
            dumped = dump_config(self.config)
            text = yaml.safe_dump(dumped, sort_keys=False)
            with open(self.config_path, "w", encoding="utf-8") as handle:
                handle.write(text)


def _apply_fields(rule: Rule, fields: dict, levels: list[str]) -> None:
    """Validate the whole edit first, then apply it; never half-mutate."""
    condition = fields.get("condition", rule.condition)
    if condition not in _CONDITIONS:
        raise ValueError(f"unknown condition {condition!r}")
    time = fields.get("time", rule.time)
    minutes = fields.get("minutes", rule.minutes)
    if minutes is not None:
        minutes = int(minutes)
    severity = fields.get("severity", rule.severity)
    if severity not in levels:
        raise ValueError(
            f"severity {severity!r} not in levels {levels!r}"
        )
    if condition == "in_room_after":
        # must round-trip through _WHEN_AFTER on the next config load
        if not isinstance(time, str) or not re.fullmatch(
            r"([01]\d|2[0-3]):[0-5]\d", time
        ):
            raise ValueError(
                f"in_room_after rules need a time like '09:30', got {time!r}"
            )
    if condition in {"dwell_gt", "present_still_gt"} and (
        minutes is None or minutes <= 0
    ):
        raise ValueError("dwell rules need a positive minutes threshold")
    degrees = fields.get("degrees", rule.degrees)
    if condition == "temp_gt" and (
        degrees is None or float(degrees) <= 0
    ):
        raise ValueError("temp_gt rules need a positive degrees threshold")
    rule.condition = condition
    rule.time = time
    rule.minutes = minutes
    rule.degrees = float(degrees) if condition == "temp_gt" else None
    rule.severity = severity
    if "enabled" in fields:
        rule.enabled = bool(fields["enabled"])
    if "persistent" in fields:
        rule.persistent = bool(fields["persistent"])


class _ApiHandler(BaseHTTPRequestHandler):
    server_version = "homealarm-api/1.0"

    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/state":
            self._json(200, self.server.state())
        elif path == "/timeline":
            query = parse_qs(urlsplit(self.path).query)
            day = query.get("day", [datetime.now().date().isoformat()])[0]
            self._json(200, self.server.timeline(day))
        elif path == "/config":
            self._json(200, self.server.config_payload())
        elif path == "/sensors":
            self._json(200, self.server.sensors())
        elif path.startswith("/card/"):
            self._serve_card(path[len("/card/"):])
        elif path == "/":
            if self.server.ui_dir and (self.server.ui_dir / "index.html").is_file():
                self._serve_ui_index()
            else:
                self._serve_index()
        elif path == "/classic":
            self._serve_index()
        elif self.server.ui_dir and not path.startswith("/card/"):
            file_path = self.server._resolve_safe(path)
            if file_path and file_path.is_file():
                self._serve_ui_file(file_path)
            else:
                self._json(404, {"error": "not found"})

    def do_POST(self):
        path = urlsplit(self.path).path
        # drain the request body before any early response: on Windows a
        # close-with-body-pending makes the client's next read abort (RST)
        try:
            length = int(self.headers.get("Content-Length", 0))
            raw = self.rfile.read(length)
        except ValueError:
            raw = b""
        if not self._authorized():
            self._json(401, {"error": "unauthorized"})
            return
        try:
            body = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError):
            self._json(400, {"error": "invalid JSON body"})
            return
        if path == "/rules":
            status, payload = self.server.post_rules(body)
        elif path == "/config":
            status, payload = self.server.post_config(body)
        else:
            status, payload = 404, {"error": "not found"}
        self._json(status, payload)

    def do_OPTIONS(self):
        # CORS preflight for the card's cross-origin POSTs
        self.send_response(204)
        self._cors_headers()
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers",
                         "Authorization, Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _serve_card(self, name: str) -> None:
        card_dir = self.server.card_dir
        if card_dir is None:
            self._json(404, {"error": "not found"})
            return
        safe = os.path.basename(name)  # block path traversal
        file = card_dir / safe
        if not file.is_file():
            self._json(404, {"error": "not found"})
            return
        data = file.read_bytes()
        ctype = ("application/javascript" if safe.endswith(".js")
                 else "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        # Card files are edited in the working tree during development; the
        # browser must not keep a stale copy of the ES modules between loads.
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def _serve_ui_index(self) -> None:
        index_file = self.server.ui_dir / "index.html"
        data = index_file.read_text(encoding="utf-8").replace(
            "__API_TOKEN__", self.server.token
        ).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def _serve_ui_file(self, file_path: Path) -> None:
        data = file_path.read_bytes()
        suffix = file_path.suffix.lower()
        content_types = {
            ".js": "application/javascript",
            ".css": "text/css",
            ".html": "text/html; charset=utf-8",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".woff2": "font/woff2",
        }
        ctype = content_types.get(suffix, "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def _serve_index(self) -> None:
        data = INDEX_HTML.replace("__API_TOKEN__",
                                  self.server.token).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def _cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")

    def _authorized(self) -> bool:
        header = self.headers.get("Authorization", "")
        return hmac.compare_digest(header, f"Bearer {self.server.token}")

    def _json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, format, *args):
        pass  # keep daemon output clean


def serve(api_host, api_port, token, store, config, tracker, *,
          config_path=None, ha=None, card_dir=None, ui_dir=None) -> ApiServer:
    """Start the API on (api_host, api_port) in a daemon thread; return it."""
    server = ApiServer(
        api_host, api_port, token, store, config, tracker,
        config_path=config_path, ha=ha, card_dir=card_dir, ui_dir=ui_dir,
    )
    thread = threading.Thread(
        target=server.serve_forever, name="homealarm-api", daemon=True
    )
    thread.start()
    return server
