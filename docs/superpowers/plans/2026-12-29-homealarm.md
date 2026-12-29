# Home Alarm Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A config-driven Home Assistant add-on daemon that tracks an elderly person's room-by-room presence, evaluates per-room rules, pauses on multi-person, notifies caregivers, and feeds a responsive custom Lovelace card.

**Architecture:** A Python daemon (custom HA add-on) owns all logic and config: it reads presence from HA, keeps a presence state machine, records a SQLite timeline, evaluates rules and multi-person debounce, dispatches notifications, and serves JSON + an authenticated write API. A vanilla-JS custom Lovelace card renders the room grid / expandable room panel / timeline / filters / banner and writes rule edits back through that API.

**Tech Stack:** Python 3.11+ (daemon, pytest), SQLite, YAML config, HA REST API; vanilla JS custom element + Lit-free shadow DOM for the card (node --test for helpers).

**Spec:** `docs/superpowers/specs/2026-12-29-homealarm-design.md`

## Global Constraints

- Single HAOS laptop; FP2 over Zigbee stick, FP300 over WiFi.
- No recurring cost; phone dashboard access via Tailscale (free) or cheap domain.
- Config-driven: rooms/sensors/zones/rules/levels/notifiers all in background YAML/JSON, edited through a visual WYSIWYG UI; daemon is single owner of config; the visual editor is the validated writer.
- Each sensor explicitly assigned to one room in config.
- Rules fire once, silent clear, re-trip fires; no acknowledgement.
- Multi-person debounce: confirm 5m, single-confirm 10m, reset-to-zero on return; multi-person can alarm by duration and by hours; `persistent` rules keep working.
- No emojis in UI; icons only. Responsive mobile/desktop via container queries.
- Timeline scrollable, else rolling ~12h window.

## Review Focus

- Momentary sensor overlap must not flip multi-person (debounce).
- A second person moving through and entering the FP300 view must still count after confirm.
- On return to single mode all timers reset to 0 and paused trips do not reopen.
- A rule that is `persistent` keeps firing while multi-person.
- A room with zero sensors renders disabled, never "occupied".
- In-card rule edit with a stale config version is rejected and reverted.

---

## Config example (user-friendly YAML)

The loader accepts this friendly form and maps it to the internal dataclasses.
`when` is parsed as: `after HH:MM` (in_room_after), `longer than Nm` (dwell_gt),
`still for longer than Nm` (present_still_gt).

```yaml
rooms:
  bedroom:  { name: Bedroom }
  bathroom: { name: Bathroom }
  hall:     { name: Hall & front door }
  living:   { name: Living room }
  kitchen:  { name: Kitchen }
  garage:   { name: Garage }

sensors:
  - entity: binary_sensor.fp2_bedroom     # HA entity id
    room: bedroom
    zones: [bed, walkpast]                # optional, FP300
    count_people: true                    # use target count for multi-person
  - entity: binary_sensor.fp2_bathroom
    room: bathroom
  - entity: binary_sensor.fp300_living
    room: living
    zones: [sofa, table]
    count_people: true

levels: [normal, urgent, attention]       # attention optional

rules:
  - room: bedroom
    when: after 09:30
    level: urgent
  - room: bathroom
    when: longer than 60m
    level: urgent
  - room: living
    when: still for longer than 120m
    level: urgent
    persistent: true

multi_person:
  confirm: 5m
  back_to_single: 10m
  alarm_after: 30m                        # optional
  alarm_between: ["22:00", "07:00"]       # optional night window

notify:
  recipients:
    - { name: Alice, via: telegram }
    - { name: Bob,   via: telegram }
```

### Task 0: Dev environment

**Files:** none (environment setup only).

- [ ] Step 1: In the VM, install pytest (`pip install pytest`) and confirm `python -m pytest` runs.
- [ ] Step 2: Confirm the HAOS laptop is reachable on the network; discover its IP and create a long-lived HA access token (Settings > People > Security); store base URL + token in a local `.env` (gitignored).
- [ ] Step 3: Confirm `git init` works and a first commit succeeds.
- [ ] Step 4: Record the dev loop in README: run daemon locally against live HA via the token; load the card by adding `card/homealarm-card.js` as a Lovelace resource.

### Task 1: Repo, config schema, loader

**Files:**
- Create: `homealarm/config.py`, `homealarm/__init__.py`, `tests/test_config.py`, `config.example.yaml`, `.gitignore`
- Init git repo.

**Interfaces:**
- Produces: dataclasses `Room(id,name)`, `Sensor(entity_id,room,zones,multi_person)`, `Rule(room,condition,time,minutes,severity,enabled,persistent)`, `MultiPersonConfig(confirm_minutes,single_confirm_minutes,alarm_after_minutes,alarm_hours)`, `Config(rooms,sensors,rules,levels,multiperson,notifiers,recipients)`; `load_config(path)->Config`. The friendly YAML is the background storage format; users edit it via the visual editor (Task 11), not by hand.

- [ ] Step 1: `git init`, add `.gitignore` (`__pycache__/`, `*.pyc`, `.pytest_cache/`, `homealarm.db`).
- [ ] Step 2: Write failing test `test_load_valid_config` asserting a full `config.example.yaml` loads into the dataclasses with exact values (rooms=6, a rule's severity, multiperson.confirm_minutes==5).
- [ ] Step 3: Run to verify FAIL.
- [ ] Step 4: Implement `config.py` dataclasses + `load_config` (YAML parse + validation: sensor.room must exist, rule.severity in levels, condition in {dwell_gt,present_still_gt,in_room_after}).
- [ ] Step 5: Run to verify PASS.
- [ ] Step 6: Write failing test `test_invalid_sensor_room_rejected`.
- [ ] Step 7: Implement validation; verify PASS.
- [ ] Step 8: Commit.

### Task 2: SQLite store (timeline + alarms)

**Files:**
- Create: `homealarm/store.py`, `tests/test_store.py`

**Interfaces:**
- Consumes: nothing.
- Produces: `Store(path)`; methods `add_event(ts,room,zone,kind)`, `add_alarm(ts,room,rule,level)`, `clear_alarm(ts,id)`, `set_alarm_paused(id,paused)`, `timeline(day)->list[Event]`, `alarms()->list[Alarm]`, `config_version()->int`, `bump_config_version()`.

- [ ] Step 1: failing test `test_add_and_read_timeline` (insert 3 events, read back ordered).
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `store.py` (sqlite3, tables events/alarms/meta).
- [ ] Step 4: verify PASS.
- [ ] Step 5: failing test `test_alarm_lifecycle` (add, pause, clear; read states).
- [ ] Step 6: implement; verify PASS.
- [ ] Step 7: Commit.

### Task 3: Presence state machine

**Files:**
- Create: `homealarm/state.py`, `tests/test_state.py`

**Interfaces:**
- Consumes: `Config`.
- Produces: `PresenceTracker(config)`; `update(states: dict[entity_id,bool], now: datetime)->Snapshot` where `Snapshot(current_room, since, room_last_seen: dict, occupied_rooms: set, target_counts: dict)`.

- [ ] Step 1: failing test `test_current_room_follows_presence` (bedroom on -> current bedroom, since set; then off -> last_seen updated, current None).
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `state.py`.
- [ ] Step 4: verify PASS.
- [ ] Step 5: failing test `test_room_with_no_sensor_never_occupied`.
- [ ] Step 6: implement; verify PASS.
- [ ] Step 7: Commit.

### Task 4: Rule engine

**Files:**
- Create: `homealarm/rules.py`, `tests/test_rules.py`

**Interfaces:**
- Consumes: `Config`, `Snapshot`.
- Produces: `RuleEngine(config)`; `evaluate(snapshot, now)->list[Trip]` (Trip has room,rule,level,fired_ts); `resolve(trip, snapshot, now)->bool`; conditions `dwell_gt(minutes)`, `present_still_gt(minutes)`, `in_room_after(time)`.

- [ ] Step 1: failing test `test_dwell_gt_trips_after_threshold` (bathroom dwell 61m trips, 59m does not).
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `rules.py`.
- [ ] Step 4: verify PASS.
- [ ] Step 5: failing test `test_in_room_after_and_present_still`.
- [ ] Step 6: implement; verify PASS.
- [ ] Step 7: failing test `test_persistent_rule_fires_while_multiperson`.
- [ ] Step 8: implement persistent flag; verify PASS.
- [ ] Step 9: Commit.

### Task 5: Multi-person detection

**Files:**
- Create: `homealarm/multiperson.py`, `tests/test_multiperson.py`

**Interfaces:**
- Consumes: `Config`, `Snapshot`.
- Produces: `MultiPersonDetector(config)`; `update(snapshot, now)->bool` (multi_person), exposes `paused`, and on return-to-single resets all timers to 0; `alarm_due(now)->bool` for duration/hours alarms.

- [ ] Step 1: failing test `test_overlap_under_confirm_does_not_flip` (2 rooms for 3m -> not multi).
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `multiperson.py` (confirm 5m, single-confirm 10m).
- [ ] Step 4: verify PASS.
- [ ] Step 5: failing test `test_reset_on_return_to_single` (after single for 10m, timers zero, paused trips not reopened).
- [ ] Step 6: implement; verify PASS.
- [ ] Step 7: failing test `test_multi_person_alarm_by_hours`.
- [ ] Step 8: implement; verify PASS.
- [ ] Step 9: Commit.

### Task 6: Notifier abstraction

**Files:**
- Create: `homealarm/notify.py`, `tests/test_notify.py`

**Interfaces:**
- Produces: `Notifier` protocol `send(text)`; `dispatch(notifiers, text)`; a `RecordingNotifier` for tests; platform registry (telegram, telegram_bot, notify, email, pushover) resolved from config.

- [ ] Step 1: failing test `test_dispatch_sends_to_all_recipients`.
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `notify.py`.
- [ ] Step 4: verify PASS.
- [ ] Step 5: Commit.

### Task 7: HA integration (read + write back)

**Files:**
- Create: `homealarm/ha.py`, `tests/test_ha.py`

**Interfaces:**
- Consumes: `Config`.
- Produces: `HAClient(base_url, token)`; `get_states()->dict[entity_id,bool]` for configured sensors; `write_back(snapshot, alarms)` posting HA entity states; a `FakeHA` for tests.

- [ ] Step 1: failing test `test_get_states_maps_sensors`.
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `ha.py`.
- [ ] Step 4: verify PASS.
- [ ] Step 5: Commit.

### Task 8: HTTP API (read + rule edit)

**Files:**
- Create: `homealarm/api.py`, `tests/test_api.py`

**Interfaces:**
- Consumes: `Store`, `Config`, `PresenceTracker`.
- Produces: `serve(api_host, api_port, token, store, config, tracker)`; `GET /state`, `GET /timeline`, `POST /rules` (body {room,rule,fields,config_version}); rejects stale version with 409.

- [ ] Step 1: failing test `test_get_state_shape`.
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `api.py` (http.server or aiohttp).
- [ ] Step 4: verify PASS.
- [ ] Step 5: failing test `test_post_rule_stale_version_rejected`.
- [ ] Step 6: implement; verify PASS.
- [ ] Step 7: Commit.

### Task 9: Add-on packaging + main loop

**Files:**
- Create: `homealarm/__main__.py`, `addon/config.yaml`, `addon/Dockerfile`, `addon/run.sh`

**Interfaces:**
- Consumes: all modules.
- Produces: main loop wiring HA reads -> tracker -> rules -> multiperson -> store -> notify -> write_back -> api serve; add-on manifest.

- [ ] Step 1: implement `__main__.py` loop + add-on files.
- [ ] Step 2: smoke test locally with `FakeHA` and a temp config; assert state/timeline/notify fire.
- [ ] Step 3: Commit.

### Task 10: Custom Lovelace card

**Files:**
- Create: `card/homealarm-card.js`, `card/helpers.js`, `tests/card.test.js`

**Interfaces:**
- Consumes: daemon `GET /state`, `GET /timeline`, `POST /rules`.
- Produces: `<homealarm-card>` custom element; helpers `filterEvents(events,filters)`, `formatDuration(ms)`, `formatSince(ts,now)`.

- [ ] Step 1: failing node test `test_filter_and_format` for helpers.
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement `helpers.js`.
- [ ] Step 4: verify PASS.
- [ ] Step 5: implement `homealarm-card.js` (room grid + highlight + dwell counter; expandable panel with editable rules + room timeline; activity timeline with inline alarms + configurable filters; multi-person banner icon-only; container-query responsive; no emojis).
- [ ] Step 6: manual verification in HA (load card, check grid/expand/timeline/filters/banner on desktop + mobile width).
- [ ] Step 7: Commit.

### Task 11: Visual configuration editor

**Files:**
- Create: `card/config-editor.js`, `tests/card-config.test.js`

**Interfaces:**
- Consumes: daemon `GET /config`, `GET /sensors` (available HA entities), `POST /config`.
- Produces: `<homealarm-config>` custom element: room tiles (add/remove by name); per-room sensor attach via HA-entity dropdown + zones + count_people; rule editor (condition dropdown, time/threshold input, severity picker, persistent toggle); multi-person confirm/back_to_single/alarm_after/alarm_between inputs; recipients (name + notifier picker). Writes back via `POST /config`.

- [ ] Step 1: failing node test for the editor's pure helpers (serialize/deserialize config form <-> JSON).
- [ ] Step 2: verify FAIL.
- [ ] Step 3: implement helpers + `config-editor.js`.
- [ ] Step 4: verify PASS.
- [ ] Step 5: manual verification in HA (add a room, attach a sensor, add a rule, change multi-person, add a recipient; confirm background YAML updates).
- [ ] Step 6: Commit.

### Task 12: Dashboard wiring + docs

**Files:**
- Create: `README.md`, `docs/dashboard.example.yaml`

- [ ] Step 1: write README (install add-on, config, card resource, remote access via Tailscale/domain).
- [ ] Step 2: example Lovelace dashboard YAML referencing the card.
- [ ] Step 3: Commit.