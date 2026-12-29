# Handover — implementation

Purpose: the dev environment is finished (pytest installed, `.env` holds
`HA_BASE_URL` + `HA_TOKEN`, git repo initialized, card resource loadable). It is
now time to implement. Read the spec and plan first.

## Preconditions (done)

- `python -m pytest` works; `node --test` works.
- `.env` has `HA_BASE_URL` and `HA_TOKEN` for the live HAOS laptop.
- Git repo initialized in `C:\Users\local\Documents\homealarm`.

## Where things live

- Spec: `docs/superpowers/specs/2026-12-29-homealarm-design.md`
- Plan (task-by-task, TDD): `docs/superpowers/plans/2026-12-29-homealarm.md`
- Daemon package: `homealarm/` (config, store, state, rules, multiperson,
  notify, ha, api, __main__).
- Card: `card/homealarm-card.js` + `card/helpers.js`.
- Tests: `tests/` (pytest) and `tests/card.test.js` (node).
- Config example: `config.example.yaml` (friendly YAML form; see plan).

## Task order (from the plan)

0 dev env (done) → 1 config loader → 2 SQLite store → 3 presence state machine
→ 4 rule engine → 5 multi-person → 6 notifier → 7 HA integration → 8 HTTP API →
9 add-on + main loop → 10 custom card → 11 visual config editor → 12
docs/dashboard. Configuration is edited visually (Task 11); the YAML/JSON is
background storage only.

## Key interfaces (so tasks compose)

- `load_config(path)->Config`; dataclasses Room/Sensor/Rule/MultiPersonConfig.
- `Store(path)`: add_event/add_alarm/clear_alarm/set_alarm_paused/timeline/
  alarms/config_version/bump_config_version.
- `PresenceTracker(config).update(states, now)->Snapshot(current_room, since,
  room_last_seen, occupied_rooms, target_counts)`.
- `RuleEngine(config).evaluate(snapshot, now)->list[Trip]`, `.resolve(...)`.
- `MultiPersonDetector(config).update(snapshot, now)->bool`, `.alarm_due(now)`.
- `dispatch(notifiers, text)`; `HAClient(base_url, token).get_states()`.
- `serve(...)` exposes GET /state, GET /timeline, POST /rules (409 on stale).
- Card `<homealarm-card>` reads those endpoints; helpers filterEvents/
  formatDuration/formatSince.
- `<homealarm-config>` (Task 11) reads `GET /config` + `GET /sensors` and writes
  via `POST /config`.

## How to run / test

- `python -m pytest tests/ -v`
- `node --test tests/card.test.js`
- Commit after every task (plan has commit steps).

## Next action

Start at Task 1 (config loader) and work down the plan, one task at a time,
running its tests before each commit.