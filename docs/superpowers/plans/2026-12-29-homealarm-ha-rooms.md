# Home Alarm — rooms from Home Assistant (single source of truth) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make Home Assistant the single source of truth for rooms: rooms are HA areas (minus an ignore list) and a sensor's room is the area it is assigned to in HA; the config stops declaring `rooms:` and per-sensor `room:`.

**Architecture:** A new stdlib websocket client reads HA's area + entity registries into a `Discovery`; a pure `resolve_rooms` folds that with the config (and `ignore_rooms`) into a rooms dict and a sensor→room map; the daemon caches the last good discovery, refreshes it periodically, and feeds the tracker and the API. The API merges discovered rooms into the `GET /config` payload so the existing card keeps working unchanged. The schema change lands additively first (legacy `rooms`/`room` stay optional) and is removed in the final cleanup, so the suite is green after every task.

**Tech Stack:** Python 3.11+ (stdlib only — no new dependencies), pytest; the visual editor is vanilla JS tested with `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-29-homealarm-ha-rooms-design.md`

## Global Constraints

- Python 3.11+, stdlib only in the daemon (no new pip dependencies); the websocket client is built from `socket`/`base64`/`hashlib`/`struct`.
- HA is on the LAN, port 80, Bearer token from `.env` (`HA_BASE_URL`, `HA_TOKEN`).
- Areas are websocket-only: `/api/areas` is 404 and entity states carry no `area_id`; use `areas/area_registry/list` and `config/entity_registry/list`.
- The daemon is the single owner of config; `POST /config` never persists rooms (they are discovered).
- No emojis in the UI (icons only); the card is unchanged — rooms reach it through the `GET /config` payload.
- The suite (`python -m pytest tests/ -q`, `node --test tests/card-config.test.js`) must be green after every task.

## Review Focus

The spec implies these failure modes no happy-path test covers; each is pinned by a test in the owning task below.

- HA unreachable at startup → the daemon must not crash; it serves an empty room set and keeps polling. (Task 3 test)
- A configured sensor with no area in HA → still polled, contributes to no room. (Task 3 test)
- An ignored area that still has sensors → the area gets no tile and its sensors occupy no room. (Task 2 test)
- A legacy config carrying `rooms:` / `room:` → the loader ignores it and warns once instead of crashing. (Task 1 test)
- A discovery refresh that fails after a good discovery → the last known rooms are kept so the dashboard does not blank. (Task 3 test)

---

### Task 1: Config schema, additive (`homealarm/config.py`)

**Files:**
- Modify: `homealarm/config.py`
- Modify: `config.example.yaml`, `docs/dashboard.example.yaml`
- Test: `tests/test_config.py`

**Interfaces:**
- Produces: `Config(..., ignore_rooms: list[str] = field(default_factory=list))` (added last so existing positional construction keeps working); `Sensor.room` becomes optional (`room: str | None = None`); `Config.rooms` becomes optional (`rooms: dict[str, Room] = field(default_factory=dict)`). `config_from_dict` accepts the new shape (sensors without `room`, top-level `ignore_rooms`) and the legacy shape (a `rooms:` block / per-sensor `room:`), warning once via `logging.getLogger(__name__).warning` when it sees legacy keys. `dump_config` writes `ignore_rooms` and, while legacy fields are still optional, keeps writing `rooms`/`room` only if present.

- [ ] **Step 1: Write the failing tests** in `tests/test_config.py`: a new-shape config (sensors without `room`, `ignore_rooms: [garage]`) round-trips through `config_from_dict`/`dump_config`; a legacy config with `rooms:`/`room:` loads without error and warns once; `ignore_rooms` defaults to `[]`.

```python
def test_legacy_rooms_block_ignored_with_warning(caplog):
    cfg = config_from_dict({"rooms": {"bedroom": {"name": "Bedroom"}},
                            "sensors": [{"entity": "binary_sensor.a", "room": "bedroom"}]})
    assert cfg.sensors[0].entity_id == "binary_sensor.a"
    assert cfg.ignore_rooms == []
    assert "rooms" in caplog.text
```

- [ ] **Step 2: Run** `python -m pytest tests/test_config.py -q` — Expected: FAIL.
- [ ] **Step 3: Implement** the additive schema change in `homealarm/config.py` (add `ignore_rooms`, make `rooms`/`room` optional, tolerate + warn on legacy keys). Update `config.example.yaml` and `docs/dashboard.example.yaml` to the new shape (sensors without `room`, top-level `ignore_rooms: []`). Do not remove the legacy fields yet (Task 6 does).
- [ ] **Step 4: Run** `python -m pytest tests/ -q` — Expected: PASS (old tests still pass; fields are optional).
- [ ] **Step 5: Commit** `git add homealarm/config.py config.example.yaml docs/dashboard.example.yaml tests/test_config.py && git commit -m "feat: config adds ignore_rooms, rooms/room become optional"`.

---

### Task 2: Discovery + resolution (`homealarm/discovery.py`)

**Files:**
- Create: `homealarm/discovery.py`
- Test: `tests/test_discovery.py`

**Interfaces:**
- Consumes: `homealarm.config.Room`, `Config.ignore_rooms`, `Config.sensors` (Task 1).
- Produces:
  - `@dataclass Area(area_id: str, name: str)`
  - `@dataclass Discovery(rooms: dict[str, Area], sensor_area: dict[str, str])`
  - `discover(ha_base: str, token: str) -> Discovery`
  - `resolve_rooms(config: Config, discovery: Discovery) -> tuple[dict[str, Room], dict[str, str]]` — rooms sorted by area name, minus `config.ignore_rooms`; sensor→room map limited to configured sensors whose area is not ignored.

- [ ] **Step 1: Write the failing tests** in `tests/test_discovery.py`: `discover` parses an area registry and an entity registry into a `Discovery` (fake websocket server helper in the test file); `resolve_rooms` drops ignored areas, sorts by name, maps only configured sensors; a sensor whose area is ignored gets no room; an area with no sensors still appears in rooms.

```python
def test_resolve_rooms_drops_ignored_and_sorts_by_name():
    config = Config(sensors=[Sensor("binary_sensor.a"), Sensor("binary_sensor.b")],
                    ignore_rooms=["garage"])
    disc = Discovery(rooms={"bedroom": Area("bedroom", "Bedroom"),
                            "garage": Area("garage", "Garage"),
                            "living": Area("living", "Living")},
                     sensor_area={"binary_sensor.a": "bedroom",
                                  "binary_sensor.b": "garage"})
    rooms, sensor_room = resolve_rooms(config, disc)
    assert list(rooms) == ["bedroom", "living"]
    assert sensor_room == {"binary_sensor.a": "bedroom"}
```

- [ ] **Step 2: Run** `python -m pytest tests/test_discovery.py -q` — Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `homealarm/discovery.py`. A minimal RFC6455 client (socket + `Sec-WebSocket-Key` handshake, masked text frames out, unmasked JSON frames in) that authenticates with `{"type":"auth","access_token":token}`, then sends `{"id":1,"type":"areas/area_registry/list"}` and `{"id":2,"type":"config/entity_registry/list"}` and reads the two `result` frames. Build `Discovery` from them: rooms from `[{area_id,name}]`, sensor_area from `[{entity_id,area_id}]` (skip entries with no `area_id`). `resolve_rooms` sorts rooms by name, removes ignored areas, and maps only configured, non-ignored sensors.
- [ ] **Step 4: Run** `python -m pytest tests/test_discovery.py -q` — Expected: PASS.
- [ ] **Step 5: Commit** `git add homealarm/discovery.py tests/test_discovery.py && git commit -m "feat: HA area/entity registry discovery over websocket"`.

---

### Task 3: Tracker + daemon wiring (`homealarm/state.py`, `homealarm/__main__.py`)

**Files:**
- Modify: `homealarm/state.py`, `homealarm/__main__.py`
- Test: `tests/test_state.py`, `tests/test_main.py`

**Interfaces:**
- Consumes: `discover`, `resolve_rooms` (Task 2); `Config.ignore_rooms` (Task 1).
- Produces: `PresenceTracker(config: Config, sensor_room: dict[str, str] | None = None)` — when `sensor_room` is None it falls back to the legacy `{s.entity_id: s.room for s in config.sensors}`; `PresenceTracker.rebind(sensor_room: dict[str, str]) -> None` (updates `_room_of`/`_room_order`, keeps `_current_room`/`_room_last_seen`). `AlarmDaemon(..., discover_fn=discover)`; the daemon holds `self.rooms: dict[str, Room]` and `self.sensor_room: dict[str, str]`, discovers on startup, refreshes every `DISCOVERY_INTERVAL = 300` s and on config reload, caches the last good `Discovery`, and on each successful refresh calls `tracker.rebind` and sets `api.rooms`.

- [ ] **Step 1: Write the failing tests.** In `tests/test_state.py`: the tracker occupies rooms from the injected `sensor_room` map; a sensor absent from the map occupies nothing; `rebind` swaps the mapping without resetting `_current_room`/`_room_last_seen`. In `tests/test_main.py` (inject a fake `discover_fn`): startup discovery populates rooms/sensor_room and the tracker; a discovery that raises leaves rooms empty and the daemon keeps polling; a failed refresh after a good discovery keeps the last known rooms; a config reload re-resolves against the new `ignore_rooms`.

```python
def test_failed_refresh_keeps_last_known_rooms():
    calls = {"n": 0}
    def flaky(base, token):
        calls["n"] += 1
        if calls["n"] == 1:
            return Discovery(rooms={"bedroom": Area("bedroom", "Bedroom")}, sensor_area={})
        raise OSError("ha down")
    d = AlarmDaemon(cfg, ha, store, notifiers, discover_fn=flaky)
    d.poll(); first = dict(d.rooms)
    d._refresh_discovery()
    assert d.rooms == first
```

- [ ] **Step 2: Run** `python -m pytest tests/test_state.py tests/test_main.py -q` — Expected: FAIL.
- [ ] **Step 3: Implement** the tracker constructor/rebind change in `homealarm/state.py` (inject `sensor_room`, legacy fallback when None, `rebind`), and the daemon wiring in `homealarm/__main__.py` (`discover_fn`, `_refresh_discovery`, startup + 300 s + reload, cache last good, rebind tracker, set `api.rooms`).
- [ ] **Step 4: Run** `python -m pytest tests/ -q` — Expected: PASS.
- [ ] **Step 5: Commit** `git add homealarm/state.py homealarm/__main__.py tests/test_state.py tests/test_main.py && git commit -m "feat: daemon discovers rooms from HA and rebinds on refresh"`.

---

### Task 4: API serves discovered rooms (`homealarm/api.py`)

**Files:**
- Modify: `homealarm/api.py`
- Test: `tests/test_api.py`

**Interfaces:**
- Consumes: `self.rooms: dict[str, Room]` set by the daemon (Task 3); `dump_config` (Task 1).
- Produces: `GET /config` returns `{"config": {**dump_config(config), "rooms": {id: {"name": name}}}, "config_version": v}`; `POST /rules` validates `room` against `self.rooms` (400 if absent); `POST /config` persists the config without rooms.

- [ ] **Step 1: Write the failing tests** in `tests/test_api.py`: `GET /config` includes the discovered rooms under `config.rooms`; `POST /rules` with a room not in the discovered rooms returns 400; `POST /config` round-trips `ignore_rooms` and does not write rooms.

```python
def test_get_config_includes_discovered_rooms(client):
    client.rooms = {"bedroom": Room("bedroom", "Bedroom")}
    body = client.get_json("/config")
    assert body["config"]["rooms"] == {"bedroom": {"name": "Bedroom"}}
```

- [ ] **Step 2: Run** `python -m pytest tests/test_api.py -q` — Expected: FAIL.
- [ ] **Step 3: Implement** the change in `homealarm/api.py`: add `self.rooms = {}`, merge it into the `GET /config` payload, and validate `POST /rules` rooms against `self.rooms`.
- [ ] **Step 4: Run** `python -m pytest tests/ -q` — Expected: PASS.
- [ ] **Step 5: Commit** `git add homealarm/api.py tests/test_api.py && git commit -m "feat: API serves discovered rooms in /config"`.

---

### Task 5: Editor — read-only rooms + ignore list (`card/config-editor.js`)

**Files:**
- Modify: `card/config-editor.js`, `card/config-helpers.js`
- Test: `tests/card-config.test.js`

**Interfaces:**
- Consumes: `GET /config` payload with discovered `rooms` and `ignore_rooms`; `POST /config`.
- Produces: the editor renders discovered rooms read-only (no add/remove), shows a checkbox per area bound to `ignore_rooms`, and sensor rows show their discovered room read-only while still editing zones / count_people / multi_person.

- [ ] **Step 1: Write the failing tests** in `tests/card-config.test.js`: rooms render read-only from the discovered list; toggling an area checkbox updates `ignore_rooms` and the next `POST /config` carries it; a sensor row shows its discovered room and cannot be reassigned.

```js
test("ignore checkbox round-trips through ignore_rooms", async () => {
  // seed config with rooms {garage}, ignore_rooms []
  // toggle garage -> ignore_rooms == ["garage"]; POST body carries it
});
```

- [ ] **Step 2: Run** `node --test tests/card-config.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** the editor change: replace room add/remove with a read-only discovered-rooms list plus a per-area ignore checkbox; sensor rows show the discovered room read-only.
- [ ] **Step 4: Run** `node --test tests/card-config.test.js` — Expected: PASS.
- [ ] **Step 5: Commit** `git add card/config-editor.js card/config-helpers.js tests/card-config.test.js && git commit -m "feat: editor shows discovered rooms and manages ignore_rooms"`.

---

### Task 6: Cleanup + docs (`homealarm/config.py`, `README.md`, `docs/operations.md`)

**Files:**
- Modify: `homealarm/config.py`, `README.md`, `docs/operations.md`
- Test: `tests/test_config.py`; verify the README config example still loads via `load_config`.

**Interfaces:**
- Consumes: the new shape (Tasks 1–5); no consumer references legacy `rooms`/`room` anymore.
- Produces: `Config`/`Sensor`/`dump_config`/`config_from_dict` with the legacy `rooms`/`room` fields removed; updated README/operations prose.

- [ ] **Step 1: Remove** the legacy `rooms`/`room` fields from `Config`, `Sensor`, `config_from_dict`, and `dump_config` in `homealarm/config.py`; update `tests/test_config.py` to assert they are gone.
- [ ] **Step 2: Update** `README.md` and `docs/operations.md`: rooms are HA areas minus `ignore_rooms`; a sensor's room is its HA area; the config no longer declares `rooms:`/`room:`. Keep the README config example loadable.
- [ ] **Step 3: Verify** `python -c "from homealarm.config import load_config; load_config('config.example.yaml')"` and `python -m pytest tests/ -q` and `node --test tests/card-config.test.js` are all green.
- [ ] **Step 4: Commit** `git add homealarm/config.py tests/test_config.py README.md docs/operations.md && git commit -m "feat!: drop legacy rooms/room from config; docs updated"`.