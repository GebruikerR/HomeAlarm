# Home Alarm

Config-driven presence tracking for an elderly person, running as a Home
Assistant add-on daemon on an HAOS laptop, with a custom Lovelace card
for caregivers. The daemon reads binary-sensor presence from HA, keeps a
room-by-room presence state machine, evaluates per-room rules, pauses
non-persistent rules while multiple people are home, notifies caregivers,
and serves a JSON API (open read endpoints, token-authenticated writes)
that the card consumes.

The add-on's sidebar page has Dashboard and Settings tabs; on first boot
with an empty config the daemon adopts discovered presence sensors so the
dashboard shows real data.

## Installation

### As an HA add-on

The repository is the add-on: the manifest is `config.yaml` at the repo
root (slug `homealarm`, started with HA services, boot auto), the
entrypoint is `run.sh`, and `repository.json` declares the add-on for the
store.

1. In HA, add this repository as a custom add-on repository (Settings >
   Add-ons > Add-on store > ⋮ > Repositories), then install **Home Alarm**.
2. Set the add-on options:
   - `ha_url` — HA base URL. When unset, the daemon probes the standard
     add-on addresses (`http://homeassistant:8123`, then
     `http://homeassistant`) and uses the first that answers.
   - `ha_token` — long-lived access token (HA > your user profile >
     Security > Long-lived access tokens).
   - `api_token` — bearer token for the write API (default `homealarm`;
     change this in production).
   - `poll_interval` — poll interval in seconds (default 15).

   `run.sh` maps these onto the daemon's environment variables, listed
   under [Daemon knobs](#daemon-knobs).
3. The daemon keeps its state in the add-on's data directory (`/data`):
   the config is `/data/homealarm.yaml`, and the SQLite timeline database
   is created next to it as `homealarm.db`. Both survive restarts.

### Local development (fast iteration)

Do not use the release workflow (push → GitHub release → update add-on) to
iterate on code — it is for shipping only. The daemon serves the card files
straight from the working tree, so a browser refresh is all it takes to see
a change.

1. Create a local config (gitignored): copy `config.example.yaml` to
   `config.dev.yaml` and replace the placeholder sensor ids with real ones
   from your HA. A running daemon lists all entity ids at `GET /sensors`;
   a sensor's room is the HA area it is assigned to.
2. Put `HA_BASE_URL` and `HA_TOKEN` (a long-lived access token) in `.env`
   (gitignored). It is read from the working directory, so always start the
   daemon from the project root.
3. Start the daemon (Python 3.11+):

   ```
   python -m homealarm --config config.dev.yaml
   ```

4. Open **http://localhost:8300/** — a standalone dashboard with live data;
   the API token is injected server-side, so no auth setup is needed.
5. Edit `card/*.js` or `homealarm/*.py` and refresh. Use a hard refresh
   (Ctrl+F5) after card changes: the daemon sends no `Cache-Control` on
   `/card/*` and browsers cache ES modules aggressively.

Iterating inside the real HA dashboard (dev resources pointed at the local
daemon) and live reload: `docs/dev-loop.md`. Agent-facing workflow summary:
`AGENTS.md`.

## Configuration

Configuration lives in one YAML file — the add-on keeps it at
`/data/homealarm.yaml`, next to the SQLite database. The repo's
`config.example.yaml` is a generic template; replace its placeholder
entity ids with your own. The daemon is the single owner of config: every
write through the API persists the whole config back to that file and
bumps the stored `config_version`. The visual editor (`docs/dashboard.md`)
is the validated writer; the YAML is the background storage format and is
safe to edit by hand between restarts.

Rooms are not declared in the config: they are the HA areas (discovered
over the websocket area registry) minus the areas listed in `ignore_rooms`,
and a sensor's room is the HA area that sensor is assigned to. The config
only declares sensors, rules, and the ignore list.

The canonical, fully commented example is `config.example.yaml` — generic
placeholders for a fresh install. Every field is documented in the reference
below.

### Configuration reference

- `sensors` — list of `{ entity, zones, count_people }`:
  - `entity` (required): HA entity id of the binary sensor. Its room is the
    HA area the sensor is assigned to; the config does not declare it.
  - `zones` (optional): device zone names the sensor covers (for presence
  sensors with zone support).
  - `count_people` (optional, default false): use the sensor's target
    people count for multi-person detection.
- `ignore_rooms` — list of HA area ids excluded from rooms; the remaining
    discovered areas become the room tiles.
- `levels` — ordered list of severity names used by rules and the card's
  colour coding. A rule's `level` must be one of these.
- `rules` — list of `{ room, when, level, enabled, persistent }`:
  - `when` is one of three forms: `after HH:MM` (fire if still in the room
    after that time), `longer than Nm` (dwell longer than N minutes),
    `still for longer than Nm` (present and still longer than N minutes).
  - `enabled` (optional, default true) and `persistent` (optional, default
    false; persistent rules keep firing while multi-person is active).
- `multi_person` — `confirm` and `back_to_single` durations (default `5m`
  and `10m`), optional `alarm_after` duration and `alarm_between`
  `["HH:MM", "HH:MM"]` window for the multi-person alarm. Timers reset to
  zero when the house returns to single occupancy.
- `notifiers` — platform definitions consumed at deploy time.
- `notify.recipients` — list of `{ name, via }`; `via` is one of the
  registered platforms: `telegram`, `telegram_bot`, `notify`, `email`,
  `pushover`. One notification is sent per recipient per fired alarm. The
  platform senders are thin stubs wired at deploy time; a failing sender is
  logged and does not stop the loop or the other recipients.

### Daemon knobs

Runtime settings for the daemon itself:

- `HA_BASE_URL`, `HA_TOKEN` — HA connection (the add-on's `ha_url` /
  `ha_token` options map onto these).
- `HOMEALARM_API_TOKEN` — bearer token for write endpoints (default
  `homealarm`; change it in production).
- `HOMEALARM_POLL_INTERVAL` — poll interval in seconds (default 15).
- `HOMEALARM_CONFIG` / `--config` — config path (daemon default
  `/config/homealarm.yaml`; the add-on's `run.sh` passes
  `/data/homealarm.yaml`).
- `--host` (default `0.0.0.0`), `--port` (default 8300), `--db` (default
  `homealarm.db` next to the config file).

### Write-back entities

Each poll the daemon writes its snapshot back to two dedicated HA entities:

- `sensor.homealarm` — state `ok`, attributes `current_room`,
  `occupied_rooms`, `multi_person`, and the open `alarms` list.
- `binary_sensor.homealarm_multi_person` — `on` while two or more people
  are confirmed home.

### HTTP API

Served by the daemon (default port 8300). Read endpoints are open; write
endpoints require `Authorization: Bearer <HOMEALARM_API_TOKEN>` and reject
a stale `config_version` with HTTP 409.

- `GET /state` — current room, since, per-room last seen, occupied rooms,
  target counts, multi-person/paused flags, open alarms, `config_version`.
- `GET /timeline?day=YYYY-MM-DD` — merged room events and alarms for a day.
- `GET /config` — the full friendly-form config plus `config_version`.
- `GET /sensors` — every entity id HA reports.
- `POST /rules` — edit one rule: `{ room, rule: <0-based index among the
  room's rules>, fields: { condition, time, minutes, severity, enabled,
  persistent }, config_version }`.
- `POST /config` — replace the whole config: `{ config: <friendly form>,
  config_version }`. The daemon adopts the new config on its next poll; no
  restart needed.

## Lovelace card

Add `card/homealarm-card.js` (with `card/helpers.js`) and, for the visual
config editor, `card/config-editor.js` (with `card/config-helpers.js`) as
Lovelace resources, then add the `homealarm-card` card to a dashboard. Full
instructions and a ready-made dashboard YAML: `docs/dashboard.md` and
`docs/dashboard.example.yaml`.

## Remote access

The card talks to the daemon over the network. From outside the LAN, reach
the HA laptop through Tailscale (free): install Tailscale on the laptop and
on the phones, then use the laptop's Tailscale IP (or its MagicDNS name) as
the `api_base` in the card config. A cheap domain with a reverse proxy in
front of HA works equally well; the only requirement is that the phone can
reach `http://<laptop>:8300` (or whatever port you mapped).

## Operations

Adding sensors, editing rules, adding notifiers, and restoring from backup:
`docs/operations.md`.

## Documentation

- `AGENTS.md` — workflow summary for coding agents (start here).
- `docs/dev-loop.md` — the local development loop: standalone page, dev
  resources for the real HA dashboard, live reload.
- `docs/dashboard.md` and `docs/dashboard.example.yaml` — the Lovelace
  dashboard and the visual config editor.
- `docs/operations.md` — adding sensors, editing rules, notifiers, backups,
  and the config-compatibility rules every update must respect.
- `docs/handover-dev-environment.md`, `docs/handover-implementation.md` —
  environment and implementation handover notes.
- `docs/superpowers/specs/` and `docs/superpowers/plans/` — the original
  design spec and implementation plans (historical).

## Tests

- Daemon: `python -m pytest tests/ -v` (from the project root).
- Resilience (HA dies/breaks/restarts mid-loop): `python -m pytest
  tests/test_resilience.py -v`, built on the `tests/harness.py` fake HA
  (up/down/broken/malformed modes, one-shot failures, loop driver).
- Card helpers: `node --test tests/card.test.js tests/card-config.test.js`
  (Node 24; the card itself is vanilla JS, no build step).