# Home Alarm

Config-driven presence tracking for an elderly person, running as a Home
Assistant add-on daemon on a HAOS laptop, with a custom Lovelace card for
caregivers. The daemon reads binary-sensor presence from HA, keeps a
room-by-room presence state machine, evaluates per-room rules, pauses
non-persistent rules while multiple people are home, notifies caregivers,
and serves a JSON + authenticated write API that the card consumes.

The add-on's sidebar page has Dashboard and Settings tabs; on first boot
with an empty config the daemon adopts discovered presence sensors so the dashboard shows real data.

See `docs/superpowers/specs/2026-12-29-homealarm-design.md` (spec) and
`docs/superpowers/plans/2026-12-29-homealarm.md` (plan).

## Installation

### As an HA add-on

1. Copy the `addon/` directory (plus the `homealarm/` package) into your
   add-on repository structure, or install the add-on from its repository.
   The add-on manifest is `addon/config.yaml` (slug `homealarm`, started
   with HA services, boot auto).
2. The daemon runs `python3 -m homealarm --config /config/homealarm.yaml`
   (see `addon/run.sh`). Put your config at `/config/homealarm.yaml` in the
   add-on's data directory; the SQLite timeline database is created next to
   it as `homealarm.db`.
3. Provide the HA connection through the add-on options / environment:
   - `HA_BASE_URL` — HA base URL (inside the add-on container this is
     normally `http://homeassistant:8123`; the daemon's default when unset).
   - `HA_TOKEN` — long-lived access token (HA > Settings > People > your
     user > Security > Long-lived access tokens).
4. Optional environment knobs:
   - `HOMEALARM_API_TOKEN` — bearer token for the write API
     (default `homealarm`; change this in production).
   - `HOMEALARM_POLL_INTERVAL` — poll interval in seconds (default 15).
   - `HOMEALARM_CONFIG` / `--config` — config path
     (default `/config/homealarm.yaml`).
   - `--host` (default `0.0.0.0`), `--port` (default 8300), `--db`
     (default `homealarm.db` next to the config file).

### Manually (development)

From the project root, with Python 3.11+ and `pytest` installed:

```
python -m homealarm --config config.example.yaml
```

It reads `.env` (gitignored) for `HA_BASE_URL` and `HA_TOKEN` if they are
not already set in the environment.

## Configuration

Configuration lives in one YAML file (the add-on uses
`/config/homealarm.yaml`; `config.example.yaml` in the repo is a working
example). The daemon is the single owner of config: every write through the
API persists the whole config back to that file and bumps the stored
`config_version`. The visual editor (`docs/dashboard.md`) is the validated
writer; the YAML is the background storage format and is safe to edit by
hand between restarts.

Rooms are not declared in the config: they are the HA areas (discovered
over the websocket area registry) minus the areas listed in `ignore_rooms`,
and a sensor's room is the HA area that sensor is assigned to. The config
only declares sensors, rules, and the ignore list.

```yaml
sensors:
  - entity: binary_sensor.fp2_bedroom     # HA entity id
    zones: [bed, walkpast]                # optional, FP300 zones
    count_people: true                    # use target count for multi-person
  - entity: binary_sensor.fp300_living
    zones: [sofa, table]
    count_people: true

ignore_rooms: []                          # HA areas excluded from rooms

levels: [normal, urgent, attention]       # attention optional

rules:
  - room: bedroom
    when: after 09:30                     # in_room_after
    level: urgent
  - room: bathroom
    when: longer than 60m                 # dwell_gt
    level: urgent
  - room: living
    when: still for longer than 120m      # present_still_gt
    level: urgent
    persistent: true                      # keeps firing while multi-person

multi_person:
  confirm: 5m                             # two people confirmed after 5m
  back_to_single: 10m                     # back to single after 10m alone
  alarm_after: 30m                        # optional: alarm on duration
  alarm_between: ["22:00", "07:00"]       # optional night window

notifiers: []                             # platform definitions (deploy time)

notify:
  recipients:
    - { name: Alice, via: telegram }
    - { name: Bob,   via: telegram }
```

### Configuration reference

- `sensors` — list of `{ entity, zones, count_people }`:
  - `entity` (required): HA entity id of the binary sensor. Its room is the
    HA area the sensor is assigned to; the config does not declare it.
  - `zones` (optional): FP300 zone names the sensor covers.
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

## Tests

- Daemon: `python -m pytest tests/ -v` (from the project root).
- Resilience (HA dies/breaks/restarts mid-loop): `python -m pytest
  tests/test_resilience.py -v`, built on the `tests/harness.py` fake HA
  (up/down/broken/malformed modes, one-shot failures, loop driver).
- Card helpers: `node --test tests/card.test.js tests/card-config.test.js`
  (Node 24; the card itself is vanilla JS, no build step).