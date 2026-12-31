# Dashboard Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Home Alarm add-on page look like part of HA and work from the first boot: tabbed Dashboard/Settings, presence-aware tiles, a filtered sensor pool, and auto-adopted presence sensors when the config is empty.

**Architecture:** The daemon serves one HTML document (`INDEX_HTML` in `homealarm/api.py`) containing two vanilla-JS shadow-DOM custom elements (`homealarm-card`, `homealarm-config`). A tab bar in the page shows one element at a time. The editor's entity pool is filtered to `binary_sensor` entities with search and a show-all toggle. On first boot with an empty config, discovery adopts discovered presence sensors into the config file.

**Tech Stack:** Python 3.14 (pytest), vanilla JS custom elements (node --test), no build step.

**Spec:** `docs/superpowers/specs/2026-12-30-dashboard-redesign-design.md`

## Global Constraints

- Tests: `python -m pytest tests/ -v` and `node --test tests/card.test.js tests/card-config.test.js`. Both must pass after every task.
- CI and local run the same two commands; every task is verified locally before the branch is pushed. No new CI jobs are added — the integration test rides the existing pytest step.
- Keep the 409 refetch-and-retry write logic in both cards untouched.
- Keep container-query responsiveness (single column under 600px).
- No framework, no build step; cards stay shadow-DOM custom elements.
- Dark mode via `@media (prefers-color-scheme: dark)`; HA ingress injects no CSS variables into the page.
- No emojis anywhere in the UI copy.

## Review Focus

- First boot on HA with an empty config: dashboard must show adopted presence sensors and live state, not seven "no sensor" tiles (Task 1).
- Ignored areas: adopted sensors skip ignored areas; ignored rooms still render in the editor (Task 1, existing behavior kept).
- The entity wall: pool shows only `binary_sensor` entities by default; search and show-all work; chip click adds (Task 4).
- Dark theme: page and both cards stay readable under `prefers-color-scheme: dark` (Tasks 2–3).
- Concurrent edit: a stale `config_version` still refetches and retries once, then reverts with an error (existing card tests must keep passing).

---

### Task 0 (pre-task): Fake-HA integration test, wired into CI

**Files:**
- Create: `tests/fake_ha.py` — a real server speaking HA's wire protocols
- Create: `tests/test_integration.py` — end-to-end daemon test against it
- Test: `tests/test_integration.py` (it is the test)

**Interfaces:**
- Consumes: the real `homealarm.ha.HAClient` and `homealarm.discovery.discover` (they must talk to the fake over real sockets, no stubs), `homealarm.api.serve`, `homealarm.__main__.AlarmDaemon`.
- Produces: `tests/fake_ha.py` exposing `FakeHA(base_host="127.0.0.1")` with attributes `base_url`, `states: dict[str, str]`, `writes: list[dict]`, `areas: dict[str, str]` (area_id → name), `entities: list[dict]` (entity registry entries with `entity_id`, `area_id`, `device_id`), `devices: list[dict]`; methods `start()` / `stop()`. It serves over one HTTP server: `GET /api/` → 200 (probe), `GET /api/states` → the configured states, the write-back path `homealarm/ha.py` posts to → records the body into `writes`, and `GET /api/websocket` → minimal RFC6455 upgrade answering `auth` and the three registry-list requests from `areas`/`entities`/`devices`.

- [ ] **Step 1: Write `tests/fake_ha.py`**

ThreadingHTTPServer plus a raw-socket websocket handler for `/api/websocket`: read the HTTP upgrade request, reply with the 101 handshake (Sec-WebSocket-Accept = base64(sha1(key + magic))), then parse client text frames and reply with unmasked server text frames. Reuse the frame codec already written for the fake socket in `tests/test_discovery.py` if it is importable; otherwise implement the minimal text-frame encode/decode. The registry responses must match what `homealarm/discovery.py::discover` parses (`config/area_registry/list`, `config/entity_registry/list`, `config/device_registry/list`).

- [ ] **Step 2: Write the failing integration test `tests/test_integration.py`**

```python
def test_daemon_against_fake_ha_discovers_tracks_fires_and_writes_back():
    ha = FakeHA(); ha.start()
    try:
        ha.areas = {"kitchen": "Keuken"}
        ha.entities = [{"entity_id": "binary_sensor.presencekitchen",
                        "area_id": "kitchen", "device_id": None}]
        ha.states = {"binary_sensor.presencekitchen": "on"}
        config = config_from_dict({
            "levels": ["normal", "urgent"],
            "sensors": [{"entity": "binary_sensor.presencekitchen"}],
            "rules": [{"room": "kitchen", "when": "longer than 5m",
                       "level": "urgent", "enabled": True}],
        })
        # real discover + real HAClient against the fake; daemon with a
        # fake clock; poll three cycles 10m apart
        ...
        assert room discovered and sensor mapped to kitchen
        assert /state shows kitchen occupied
        assert /timeline contains the urgent alarm after the third poll
        assert ha.writes records the presence write-back
    finally:
        ha.stop()
```

Fill the `...` with the existing test_main.py daemon-construction pattern (ApiServer via `serve`, AlarmDaemon with `discover_fn=discover`, fake `now`).

- [ ] **Step 3: Run it and make it pass**

Run: `python -m pytest tests/test_integration.py -v`
Expected: PASS.

- [ ] **Step 4: Mutation-check that it tests something useful**

Temporarily break one real behavior (e.g. make `resolve_rooms` drop the sensor→room map), run the integration test, confirm it FAILS for the right reason, restore, confirm PASS again. Record the mutation and the failure message in the commit message.

- [ ] **Step 5: Commit**

```bash
git add tests/fake_ha.py tests/test_integration.py
git commit -m "Integration test: daemon end-to-end against a fake HA server"
```

The existing CI pytest step now runs this test on GitHub with no new job; the branch push is the one-time deploy.

---

### Task 1: Adopt discovered presence sensors at startup

**Files:**
- Modify: `homealarm/discovery.py` (add `adopt_presence_sensors`)
- Modify: `homealarm/__main__.py` (add `adopt_sensors_at_startup`, call it in `main`)
- Test: `tests/test_discovery.py`, `tests/test_main.py`

**Interfaces:**
- Consumes: `Discovery(rooms: dict[str, Area], sensor_area: dict[str, str])`, `Config`, `Sensor(entity_id: str, ...)`, `dump_config`, `discover(ha_base, token)` — all existing.
- Produces:
  - `homealarm.discovery.adopt_presence_sensors(config: Config, discovery: Discovery) -> Config | None` — returns a new Config with discovered presence sensors appended to `config.sensors`, or `None` when there is nothing to adopt.
  - `homealarm.__main__.adopt_sensors_at_startup(config_path: Path, config: Config, ha_base: str, ha_token: str) -> Config` — returns `config` unchanged when `config.sensors` is non-empty or discovery fails; otherwise adopts and writes the new config to `config_path`.

- [ ] **Step 1: Write the failing tests in `tests/test_discovery.py`**

```python
def test_adopt_picks_only_discovered_presence_binary_sensors():
    discovery = Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken"),
               "garage": Area("garage", "Garage")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen",
                     "binary_sensor.garage_motion": "garage",
                     "sensor.kitchen_temp": "kitchen"},
    )
    config = config_from_dict({"levels": ["normal"]})
    adopted = adopt_presence_sensors(config, discovery)
    assert [s.entity_id for s in adopted.sensors] == ["binary_sensor.presencekitchen"]
    assert config.sensors == []  # original untouched

def test_adopt_skips_ignored_areas_and_returns_none_when_nothing():
    discovery = Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen",
                     "binary_sensor.presencegarage": "garage"},
    )
    config = config_from_dict({"levels": ["normal"], "ignore_rooms": ["garage"]})
    assert adopt_presence_sensors(config, discovery) is not None
    config2 = config_from_dict({"levels": ["normal"],
                                "ignore_rooms": ["kitchen"]})
    assert adopt_presence_sensors(config2, discovery) is None
```

Import `adopt_presence_sensors` from `homealarm.discovery` at the top of the file.

- [ ] **Step 2: Run to verify they fail**

Run: `python -m pytest tests/test_discovery.py -v`
Expected: FAIL with `ImportError`/`AttributeError` (name not defined yet).

- [ ] **Step 3: Implement `adopt_presence_sensors` in `homealarm/discovery.py`**

Add `import re` and `_PRESENCE = re.compile(r"presence", re.IGNORECASE)`. The function builds `adopted = [Sensor(entity_id=e) for e in sorted(discovery.sensor_area) if e.startswith("binary_sensor.") and _PRESENCE.search(e) and discovery.sensor_area[e] in discovery.rooms and discovery.sensor_area[e] not in set(config.ignore_rooms) and e not in {s.entity_id for s in config.sensors}]`; returns `None` when empty, otherwise `dataclasses.replace(config, sensors=config.sensors + adopted)`.

- [ ] **Step 4: Write the failing test in `tests/test_main.py`**

```python
def test_adopt_at_startup_writes_config_when_empty(tmp_path, monkeypatch):
    monkeypatch.setattr("homealarm.__main__.discover", lambda base, token: Discovery(
        rooms={"kitchen": Area("kitchen", "Keuken")},
        sensor_area={"binary_sensor.presencekitchen": "kitchen"}))
    path = tmp_path / "homealarm.yaml"
    config = config_from_dict({"levels": ["normal"]})
    out = adopt_sensors_at_startup(path, config, "http://ha", "tok")
    assert [s.entity_id for s in out.sensors] == ["binary_sensor.presencekitchen"]
    assert "binary_sensor.presencekitchen" in path.read_text(encoding="utf-8")

def test_adopt_at_startup_leaves_existing_config_alone(tmp_path, monkeypatch):
    monkeypatch.setattr("homealarm.__main__.discover",
                        lambda base, token: (_ for _ in ()).throw(AssertionError))
    path = tmp_path / "homealarm.yaml"
    config = config_from_dict({"levels": ["normal"],
                               "sensors": [{"entity": "binary_sensor.a_presence"}]})
    out = adopt_sensors_at_startup(path, config, "http://ha", "tok")
    assert out is config and not path.exists()
```

Import `adopt_sensors_at_startup` from `homealarm.__main__`.

- [ ] **Step 5: Run to verify it fails**

Run: `python -m pytest tests/test_main.py -v -k adopt`
Expected: FAIL (name not defined).

- [ ] **Step 6: Implement `adopt_sensors_at_startup` in `homealarm/__main__.py` and call it from `main`**

In `homealarm/__main__.py`:

```python
def adopt_sensors_at_startup(config_path: Path, config: Config,
                             ha_base: str, ha_token: str) -> Config:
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
    config_path.parent.mkdir(parents=True, exist_ok=True)
    config_path.write_text(
        yaml.safe_dump(dump_config(adopted), sort_keys=False), encoding="utf-8")
    log.info("adopted %d presence sensors from discovery", len(adopted.sensors))
    return adopted
```

Import `adopt_presence_sensors` alongside the existing `homealarm.discovery` imports. In `main`, after `config = load_config(config_path)`, insert `config = adopt_sensors_at_startup(config_path, config, ha_base, ha_token)`.

- [ ] **Step 7: Run the full suites**

Run: `python -m pytest tests/ -v && node --test tests/card.test.js tests/card-config.test.js`
Expected: all PASS.

- [ ] **Step 8: Commit**

```bash
git add homealarm/discovery.py homealarm/__main__.py tests/test_discovery.py tests/test_main.py
git commit -m "Adopt discovered presence sensors on first boot so the dashboard works empty"
```

---

### Task 2: Page shell — tabs and dark theme

**Files:**
- Modify: `homealarm/api.py` (`INDEX_HTML`)
- Test: `tests/test_api.py`

**Interfaces:**
- Consumes: existing `ApiServer` route for `/` (returns `INDEX_HTML` with `__API_TOKEN__` replaced).
- Produces: the served page contains `<div class="tabs">` with two buttons `data-tab="dashboard"` and `data-tab="settings"`, two panes `<section id="pane-dashboard">` / `<section id="pane-settings">` each wrapping one custom element, and a `@media (prefers-color-scheme: dark)` block. The module script toggles `hidden` on the panes and the `on` class on the buttons on click.

- [ ] **Step 1: Write the failing test in `tests/test_api.py`**

Use the existing `env` fixture; `_request` JSON-decodes, so read the page raw:

```python
def test_index_page_has_tabs_panes_and_dark_theme(env):
    import urllib.request
    with urllib.request.urlopen(env.base + "/", timeout=5) as response:
        html = response.read().decode()
    assert 'data-tab="dashboard"' in html and 'data-tab="settings"' in html
    assert '<homealarm-card>' in html and '<homealarm-config>' in html
    assert 'id="pane-dashboard"' in html and 'id="pane-settings"' in html
    assert "prefers-color-scheme: dark" in html
```

- [ ] **Step 2: Run to verify it fails**

Run: `python -m pytest tests/test_api.py -v -k tabs`
Expected: FAIL.

- [ ] **Step 3: Rewrite `INDEX_HTML` in `homealarm/api.py`**

Keep the `__API_TOKEN__` replacement and the relative-`base` fetch logic. New body: header with title and a tab bar; `#pane-dashboard` (visible) wrapping `<homealarm-card>`, `#pane-settings` (hidden) wrapping `<homealarm-config>`; a click handler on `[data-tab]` that sets `hidden` on the other pane and `on` on the clicked button. Styling: HA-like page (system-ui, 1rem padding, max-width 1200px centered), tab buttons styled as underlined pills; `:root` variables as today plus a `@media (prefers-color-scheme: dark)` block overriding `--card-background-color: #1c1c1e`, `--primary-text-color: #e6e6e6`, `--secondary-text-color: #9e9e9e`, `--divider-color: rgba(255,255,255,.12)`, and body background `#111`.

- [ ] **Step 4: Run to verify it passes**

Run: `python -m pytest tests/test_api.py -v`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add homealarm/api.py tests/test_api.py
git commit -m "Serve the dashboard page as tabs with dark-theme support"
```

---

### Task 3: Dashboard card visual refresh

**Files:**
- Modify: `card/homealarm-card.js` (`STYLE`, `_renderTile`, `_renderTimelinePane` markup classes)
- Test: `tests/card.test.js`

**Interfaces:**
- Consumes: existing render pipeline and `_state`/`_configData` shapes (unchanged).
- Produces: every rendered room tile contains a `<span class="dot">` whose class is one of `dot current`, `dot occupied`, `dot empty` (current room = `current`, occupied-but-not-current = `occupied`, otherwise `empty`); rooms without sensors keep the `disabled` tile and get `dot empty`. Timeline rows keep `.tl-row`. No change to endpoints or write logic.

- [ ] **Step 1: Write the failing test in `tests/card.test.js`**

Extend the existing render test (it already builds a card instance with stubbed state/config and renders into the FakeElement shadow root). Assert:

```python
dots = root.querySelectorAll(".dot")
assert len(dots) == len(rooms)
assert any(d.classList.contains("current") for d in dots)  # current room
assert any(d.classList.contains("empty") for d in dots)    # sensorless room
```

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/card.test.js`
Expected: FAIL (no `.dot` elements).

- [ ] **Step 3: Restyle in `card/homealarm-card.js`**

In `_renderTile`, append `<span class="dot">` before the name and set its class from the same conditions already used for `tile.classList` (`current` / occupied / else empty; sensorless → `empty`). In `STYLE`: tiles get a two-line layout with the dot as a 10px colored circle (`current` = `#03a9f4`, `occupied` = `#3fb27f`, `empty` = `#9e9e9e`); current tile border uses the dot color; timeline rows get tabular times and hairline dividers; filter chips become pill-shaped with `border-radius: 999px`; all colors read CSS variables with the existing fallbacks so the dark block from Task 2 applies. Keep the container queries as they are.

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/card.test.js tests/card-config.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add card/homealarm-card.js tests/card.test.js
git commit -m "Dashboard tiles show presence dots; timeline and filters restyled"
```

---

### Task 4: Editor — filtered pool, chip add, collapsible sections

**Files:**
- Modify: `card/config-editor.js`
- Test: `tests/card-config.test.js`

**Interfaces:**
- Consumes: existing `_entities` (from `GET /sensors`), `_form`, `_save`.
- Produces:
  - `HomealarmConfig._poolEntities() -> string[]` — unassigned entities; default filter `entity.startsWith("binary_sensor.")`; when `this._showAll` is true, all unassigned; when `this._search` is non-empty, filter the current list by case-insensitive substring.
  - Pool chips carry `data-action="add-sensor-chip"` and `data-entity`; clicking one calls the existing `_addSensor` path with that entity.
  - The four non-room sections render as `<details class="section"><summary>…</summary>…</details>`; the rooms section stays open.

- [ ] **Step 1: Write the failing tests in `tests/card-config.test.js`**

Using the existing stub pattern (construct the element, set `_form`/`_entities`, call render or the helper directly):

```python
inst._entities = ["binary_sensor.a_presence", "sensor.temp", "update.ha_upd"]
inst._form = configToForm({"levels": ["normal"], "sensors": []})
assert inst._poolEntities() == ["binary_sensor.a_presence"]
inst._showAll = True
assert inst._poolEntities() == ["binary_sensor.a_presence", "sensor.temp", "update.ha_upd"]
inst._search = "upd"
assert inst._poolEntities() == ["update.ha_upd"]
```

And a render test: the rendered pool contains exactly one `.sensor-chip`, and a chip click (`_onClick` with a fake event whose `target.closest("[data-action]")` returns the chip) grows `inst._form.sensors` by that entity.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/card-config.test.js`
Expected: FAIL (`_poolEntities` not defined).

- [ ] **Step 3: Implement in `card/config-editor.js`**

Add `this._search = ""` and `this._showAll = false` in the constructor. Add `_poolEntities()` per the interface above. Replace the pool rendering in `_renderRooms` to iterate `_poolEntities()`, give each chip `data-action="add-sensor-chip"` and `data-entity`, and add above it a search `<input data-field="pool-search" placeholder="search entities">` and a `<label><input type="checkbox" data-field="show-all">show all entities</label>`. In `_onChange`, handle `pool-search` (set `_search`, re-render) and `show-all` (set `_showAll`, re-render). In `_onClick`, handle `add-sensor-chip` by pushing `{entity, room: null, zones: [], countPeople: false}` through `_save`. Wrap `_renderRules`, `_renderLevels`, `_renderMultiPerson`, `_renderRecipients` output in `<details>`/`<summary>` with the same headings; keep the focus-preservation guard in `_render` working with the new markup (the guard already matches `.edit-row, .add-form, .level-row, .mp-row`).

- [ ] **Step 4: Run to verify it passes**

Run: `node --test tests/card.test.js tests/card-config.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add card/config-editor.js tests/card-config.test.js
git commit -m "Editor pool filters to binary sensors with search; sections collapse"
```

---

### Task 5: Empty-state hint, version bump, docs

**Files:**
- Modify: `card/homealarm-card.js` (empty-state line in `_render`)
- Modify: `config.yaml` (version)
- Modify: `README.md` (one line describing the tabs)
- Test: `tests/card.test.js`

**Interfaces:**
- Consumes: `_configData.sensors` (existing).
- Produces: when `_configData.sensors` is empty, the card renders a hint line under the now-line: `No sensors configured yet — open Settings to add them.`

- [ ] **Step 1: Write the failing test in `tests/card.test.js`**

Render the card with a config whose `sensors` is `[]` and assert the rendered root text contains `No sensors configured yet`.

- [ ] **Step 2: Run to verify it fails**

Run: `node --test tests/card.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement**

In `_render`, after `_renderNowLine`, when `this._configData.sensors.length === 0`, append a `div.hint` with that text (style: secondary color, 13px). Bump `config.yaml` `version: "0.1.9"` → `version: "0.1.10"`. Add one README line: the sidebar page has Dashboard and Settings tabs; first boot adopts discovered presence sensors.

- [ ] **Step 4: Run the full suites**

Run: `python -m pytest tests/ -v && node --test tests/card.test.js tests/card-config.test.js`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add card/homealarm-card.js tests/card.test.js config.yaml README.md
git commit -m "Empty-state hint, 0.1.10 bump, README tab note"
```