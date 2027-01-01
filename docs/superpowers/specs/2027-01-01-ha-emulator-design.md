# Home Assistant emulator — design

Date: 2027-01-01
Branch: `feat/ha-emulator` (off `main`)
Status: approved approach (A); builder check passed 2027-01-01, no open questions

## Intent and why

The physical presence sensors are being taken down, but dashboard and
daemon development must continue. The emulator is a fake Home Assistant
the real `homealarm` daemon runs against unmodified: same REST and
websocket surface, seeded with the same sensor entity ids and areas, so
`HA_BASE_URL` is the only change. A built-in control page drives
automated 24 h presence simulations and on-demand alarm scenarios.

It lives in `emulator/`, a subfolder of this repo, fully independent of
`homealarm/`, `card/` and the add-on. Nothing in the daemon, card, or CI
changes.

## Goals

- Drop-in HA replacement for the daemon: `GET /api/`, `GET /api/states`,
  `POST /api/states/<entity_id>`, and `/api/websocket` registry calls.
- Seeded from a YAML config file: areas + entities (ids, room, device
  class, friendly name). User-editable; entities (e.g. the simulated
  bedroom sensor) can be deleted.
- Three scenario schedules, defined as editable Python code:
  - `realistic_single`: one elderly person on a realistic 24 h schedule,
    leaves the house exactly once.
  - `fast_switching`: one person walking room to room, a few minutes each.
  - `multiperson_realistic`: two people, ~2 h loop; every 2 h a 30 min
    single-person transition.
- Global speed multiplier: simulated time advances at `speed ×` real
  time (speed 2 → a 24 h schedule plays in 12 h). Affects the simulation
  clock only; the daemon still polls at its own pace.
- Control page (single static HTML file, vanilla JS, no build):
  scenario picker, speed control, start/pause/reset, simulated clock,
  live sensor states, last daemon write-back, and four alarm buttons:
  - bedroom after 09:30 (force bedroom presence)
  - bathroom > 60 min (force bathroom presence)
  - living room still > 120 min (force living-room presence)
  - multi-person night alarm (force two rooms occupied)
- Alarm triggers work on top of any running scenario as temporary
  overrides: hold the targeted room(s) on for a fixed simulated
  duration, then release back to the schedule.

## Non-goals / anti-goals

- Not a general HA emulator: no services, no history API, no frontend
  compatibility, no authentication (any bearer token accepted).
- No changes to `homealarm/`, `card/`, add-on files, or CI workflows.
- No persistence of simulation state across restarts (config + code only).
- No new pip dependencies (stdlib only, matching the repo's style).
- Not a replacement for the real HA in production; the daemon's real
  config stays pointed at real HA outside development.

## Constraints (from live-HA recon, 2027-01-01)

The daemon's exact contract, verified against the running daemon and
live HA (192.168.3.193):

- **Presence**: only `entity_id` + `state == "on"` is read
  (`__main__.poll`). Multi-person = ≥2 occupied rooms simultaneously
  (`multiperson._raw_multi`); the FP2 living-room sensor is a plain
  on/off binary sensor, so counts never exceed 1 through the poll path.
- **"Still" rules** (`present_still_gt`) are continuous presence
  (`rules.py` controller ruling) — schedules need on/off only.
- **Climate**: any entity with `attributes.device_class` in
  {temperature, humidity, illuminance} and a numeric state contributes
  to room env (`state.derive_environment`), mapped to rooms via the
  entity registry. Optional in the emulator seed; nice for realism.
- **Write-back**: `POST /api/states/sensor.homealarm` with
  `{"state": "ok", "attributes": {current_room, occupied_rooms,
  multi_person, alarms}}` and `POST /api/states/binary_sensor.homealarm_
  multi_person` with `{"state": "on"|"off"}`. The emulator stores POSTs
  so `GET /api/states` reflects them and the control page can show them.
- **Websocket** (`/api/websocket`): client sends
  `{"type": "auth", "access_token": ...}`; server replies `auth_ok`
  (extra messages are ignored by the client). Then three requests by id:
  `config/area_registry/list` → `[{area_id, name}]`,
  `config/entity_registry/list` → `[{entity_id, area_id, device_id}]`,
  `config/device_registry/list` → `[{id, area_id}]`, each answered with
  `{"type": "result", "id": N, "result": [...]}`. Re-read every 300 s;
  failure is tolerated (daemon keeps last rooms).
- **Live areas**: bathroom, hallway, garage, home, kitchen, bedroom,
  living_room. **Live presence sensors**: kitchen, hallway, bathroom
  (`*_presence`), living room (FP2, `count_people: true` in config).
  No bedroom sensor exists in real HA — the emulator simulates one
  (`binary_sensor.presencebedroom_presence`, area `bedroom`), per user
  decision, and it is deletable via the emulator config.
- **Caveat to document**: `config.dev.yaml` currently lists
  `ignore_rooms: [home, bedroom, garage]`, so the bedroom rule cannot
  fire until `bedroom` is removed from that list. The emulator README
  says so; the emulator itself changes nothing in the daemon config.
- Daemon polls every 15 s (`HOMEALARM_POLL_INTERVAL`), discovery at
  startup and every 300 s.

## Approaches considered

- **A. Standalone stdlib Python server, drop-in (chosen).** One process
  emulates the HA surface; the unmodified daemon runs against it. Zero
  dependencies; the websocket part is small (the repo's `discovery.py`
  is a stdlib websocket client whose mirror the server needs). Chosen
  by the user.
- **B. Patch the daemon with a fake HA client.** Rejected: touches
  daemon code, which the user ruled out.
- **C. Real HA in Docker with simulated devices.** Rejected: heavy, and
  the simulation still has to be hand-written on top.

## The how (decided)

- **Language/runtime**: Python 3 stdlib only (`http.server`,
  `threading`, `socket` for websocket). No pip dependencies.
- **Layout**:

  ```
  emulator/
    __init__.py
    __main__.py        # python -m emulator [--config emulator/config.yaml]
    config.yaml        # seed: areas, entities, defaults (port, scenario, speed)
    scenarios/
      __init__.py      # registry: name -> loader
      realistic_single.py
      fast_switching.py
      multiperson_realistic.py
    engine.py          # simulated clock, speed, event application, overrides
    server.py          # HTTP + websocket + control API + static page
    web/index.html     # control dashboard (single file, vanilla JS)
    README.md          # run instructions, bedroom ignore_rooms caveat
  tests/test_emulator.py   # engine + server contract tests (pytest)
  ```

- **Scenario format**: each scenario file exposes
  `build(sim: Sim) -> None` where `Sim` records events like
  `sim.every_day(start="07:00", end="07:30", room="bedroom")`,
  `sim.at("08:10", room="kitchen", on=True)`, `sim.leave_house(...)`,
  `sim.persons([...])` for multi-person. Timelines are plain data in
  code, editable by hand; the engine walks them against simulated
  minutes (0–1439, wrapping daily). Exact event API is the builder's
  call; it must stay readable and support the three scenarios plus
  alarm overrides.
- **Simulated clock**: starts at 00:00 simulated on start/reset,
  advances at `speed ×` real time. Speed change takes effect live.
  Pause freezes it. Scenario events are keyed on simulated time-of-day,
  so the 24 h schedule compresses/stretches with speed.
- **Alarm overrides**: `POST /control/alarm/<name>` holds the targeted
  room(s) on for a fixed simulated duration (bedroom/bathroom/living:
  90 simulated minutes; multi-person: two rooms, 45 simulated minutes —
  enough to pass the 5 m confirm and the 30 m alarm_after), stacked on
  top of the running scenario, then released. Buttons in the page call
  these endpoints. Triggering is independent of the simulated clock
  (rules fire off the current simulated time, e.g. bedroom presence at
  14:00 still trips `after 09:30`).
- **Control API** (JSON, same server): `GET /control/state` (clock,
  speed, scenario, running, sensor states, last write-back),
  `POST /control/scenario`, `POST /control/speed`,
  `POST /control/start|pause|reset`, `POST /control/alarm/<name>`.
- **HA surface**: `GET /api/` → 200 `{"message": "API running."}`;
  `GET /api/states` → stored states; `POST /api/states/<id>` → store
  `{"state", "attributes"}`; websocket per the contract above. Any
  bearer token accepted. Port default **8124** (configurable).
- **Seed entities** (in `config.yaml`, mirroring live HA): the 4 real
  presence sensors with their real ids and areas, the simulated bedroom
  sensor, the two write-back entities, plus per-room climate entities
  (temperature/humidity) so the env path is exercised. Each entry
  deletable.
- **Tests**: pytest under `tests/` — engine (timeline → expected states
  at given simulated times, speed math, overrides), config loading
  (deleting the bedroom entry works), server endpoints (states GET/POST,
  websocket handshake + registry results), and a daemon-contract test:
  the real `homealarm.discovery.discover()` pointed at a running
  emulator server returns the seeded rooms.

## Left to the builder

- Exact `Sim` event API and scenario file contents (the three schedules
  themselves: times, room order, the single house exit in
  `realistic_single`, the 2 h/30 min structure in `multiperson_realistic`).
- Threading model for the websocket + HTTP server (single threaded
  HTTPServer with a websocket handler thread is acceptable).
- Control-page styling.
- Climate seed values (any plausible static/slowly-varying numbers).

## Out of scope reminders

- No version bump, tag, or release (user's decision, per AGENTS.md).
- The open `feat/react-standalone-dashboard` PR waits untouched; this
  work branches off `main`.