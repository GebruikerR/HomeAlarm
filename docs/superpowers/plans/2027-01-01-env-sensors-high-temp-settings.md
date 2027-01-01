# Environment sensors, high-temp rule, native settings — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add environment sensor ingestion (lux per room, global avg temperature/humidity), a `temp_gt` "hotter than" rule shown subtly on the dashboard, and a native React settings editor replacing the legacy Lovelace config editor — all in the standalone dashboard PR.

**Architecture:** The daemon fetches `/api/states` once per poll and derives presence booleans plus per-room climate readings from it; the rule engine gains a `temp_gt` condition evaluated against the room's highest temperature; `/state` carries the new fields additively. The UI reads them for a muted header line, tile lux text and a small level badge; a new native `Settings` component (built on `ui/src/rules.ts`) replaces the legacy editor mount.

**Tech Stack:** Python 3.12 stdlib daemon (yaml for config), React 19 + Vite + Tailwind v4 + native shadcn (Base UI) components, vitest + @testing-library/react, pytest.

**Spec:** `docs/superpowers/specs/2027-01-01-env-sensors-high-temp-settings-design.md`

## Global Constraints

- No version bumps, tags, or releases (user's decision).
- Config schema changes are additive: old configs keep loading; startup never rewrites an existing config (`tests/test_config_compat.py` stays green untouched).
- `config.example.yaml` stays generic; only touch it if `tests/test_config.py` tolerates the addition (check first; prefer leaving it alone).
- Daemon stays stdlib-only apart from PyYAML; no new daemon dependencies.
- Lovelace card (`card/`) and `/classic` page unchanged; `card/config-editor.js` stays in the repo.
- Commit on branch `feat/react-standalone-dashboard`; never push to `main`, never merge.
- Test commands: daemon `python -m pytest tests/ -q`; ui `cd ui && npm run test`, `npm run typecheck`, `npm run build`.

## Review Focus

- A temperature sensor reporting `"unavailable"` or `"unknown"` (HA string states) must be skipped, not crash `float()`.
- A room with no temperature sensors must not trip `temp_gt` and must not break the tile (None-safe).
- Old config files (without `hotter than` rules) must still load and round-trip.
- The settings editor must not save a form that `validateForm` rejects, and must recover from a 409 stale `config_version` by refetching.
- The high-temp indicator must stay subtle: no `role="alert"` banner for temp alarms (the existing multi-person banner semantics in `Banner.test.tsx` must not change).

---

### Task 1: Daemon — environment ingestion + `temp_gt` rule + `/state` fields

**Files:**
- Modify: `homealarm/state.py` (add `RoomEnv`, `Environment`, `derive_environment`; extend `Snapshot` and `PresenceTracker.update`)
- Modify: `homealarm/ha.py` (add `get_all_states`; reuse in `get_states`; `FakeHA` in `tests/fake_ha.py` implements it)
- Modify: `homealarm/config.py` (`_WHEN_HOTTER`, `Rule.degrees`, `_parse_when` 4-tuple, `_when_string`)
- Modify: `homealarm/rules.py` (`temp_gt` branch)
- Modify: `homealarm/__main__.py` (one fetch per poll; pass environment into `tracker.update`)
- Modify: `homealarm/api.py` (`state()` payload)
- Test: `tests/test_environment.py` (new), extend `tests/test_rules.py`, `tests/test_state.py`

**Interfaces:**
- Produces (used by Task 2/3 UI):
  - `/state` gains `environment: dict[str, {"temperature": float|None, "humidity": float|None, "lux": float|None}]` (temperature = max of the room's sensors, humidity/lux = means), `avg_temperature: float|None`, `avg_humidity: float|None`.
  - `state.py`: `@dataclass RoomEnv: temperature: float | None; humidity: float | None; lux: float | None` (all default None).
  - `state.py`: `derive_environment(states: list[dict], sensor_room: dict[str, str]) -> Environment` where `Environment` is `@dataclass` with `room_env: dict[str, RoomEnv]`, `avg_temperature: float | None`, `avg_humidity: float | None`. Keep entities whose `attributes.device_class` ∈ {`temperature`, `humidity`, `illuminance`} and whose `state` parses as float; skip anything else (incl. `"unavailable"`).
  - `PresenceTracker.update(self, states, now, environment=None)` stores the environment on the snapshot (default keeps old callers working).
  - `config.py`: `Rule.degrees: float | None = None`; `_parse_when(when) -> tuple[str, str | None, int | None, float | None]` with `hotter than 28°` / `hotter than 28.5` / `hotter than 28`; `_when_string` emits `hotter than {degrees:g}°`.
  - `rules.py`: `temp_gt` holds when `snapshot.room_env[rule.room].temperature is not None and > rule.degrees`.

- [ ] **Step 1: Write failing tests** — `tests/test_environment.py`:
  - `test_derive_environment_filters_and_averages`: raw states list with a temperature (`"state": "23.5"`, device_class temperature, mapped room `kitchen`), a second temperature in `kitchen` (`25.0`), a humidity in `kitchen`, an illuminance in `kitchen`, an unmapped temperature entity, a `"unavailable"` temperature, and a `sensor.foo` with device_class `pressure` numeric → assert `room_env["kitchen"].temperature == 25.0` (max), humidity/lux means, `avg_temperature` == mean over ALL numeric temperature sensors (mapped + unmapped), pressure/unavailable skipped.
  - `test_derive_environment_empty`: empty inputs → all None / empty dicts.
  - Extend `tests/test_config.py`: parse `when: hotter than 28°` → condition `temp_gt`, degrees 28.0; dump round-trip emits the same string; `hotter than 28.5` keeps 28.5.
  - Extend `tests/test_rules.py`: `temp_gt` trip fires when room temp above threshold, not below, and not when the room has no reading; `resolve` clears when temperature drops.
  - Extend `tests/test_api.py` (or `test_integration.py` where `state()` is covered): payload contains `environment`, `avg_temperature`, `avg_humidity` keys.
- [ ] **Step 2: Run to verify failure** — `python -m pytest tests/test_environment.py -q` → FAIL (ImportError/attribute errors).
- [ ] **Step 3: Implement** per the Interfaces block: `RoomEnv`/`Environment`/`derive_environment` in `state.py`; `Snapshot` gains `room_env: dict = field(default_factory=dict)`, `avg_temperature: float | None = None`, `avg_humidity: float | None = None`; `update(..., environment=None)`; `ha.py` `get_all_states()` + `get_states` built on it; `tests/fake_ha.py` gains `get_all_states` (serve its stored states list, same shape as HA: `entity_id`, `state`, `attributes`); config/rules changes; `__main__.py` loop: `raw = self.ha.get_all_states()`, presence booleans via a small helper over `raw` for the configured sensor ids, `env = derive_environment(raw, self.sensor_room)` (use the loop's current sensor→room map), pass to `tracker.update`; `api.state()` adds the three keys.
- [ ] **Step 4: Run full daemon suite** — `python -m pytest tests/ -q` → all pass (incl. `test_config_compat.py`, `test_resilience.py` untouched).
- [ ] **Step 5: Commit** — `git add homealarm tests && git commit -m "feat: ingest climate sensors, add hotter-than rule and environment state fields"`.

---

### Task 2: UI — environment display on the dashboard (lux, averages, subtle temp indicator)

**Files:**
- Modify: `ui/src/types.ts` (`StatePayload.environment`, `avg_temperature`, `avg_humidity`)
- Modify: `ui/src/rules.ts` (`temp_gt` in `ParsedWhen`, `WHEN_HOTTER = /^hotter than (\d+(?:\.\d+)?)°?$/`, `parseWhen`, `whenString`)
- Modify: `ui/src/lib/helpers.ts` (`activeTempAlarms(alarms)` → alarms whose `rule` parses to `temp_gt` and not cleared; `fmtAvg(v, unit)` helper)
- Modify: `ui/src/components/RoomTile.tsx` (lux line + temp badge)
- Modify: `ui/src/components/Dashboard.tsx` (header averages + chip)
- Test: `ui/src/components/RoomTile.test.tsx` (new), extend `ui/src/rules.test.ts`

**Interfaces:**
- Consumes: Task 1 `/state` fields.
- Produces: `RoomTile` renders, when `environment[room].lux != null`, a muted `{Math.round(lux)} lx` text; when an active temp alarm exists for the room, a `Badge` (variant per level via existing `levelText`/level colors) showing e.g. `29°`; `Dashboard` header status line gains muted `21.7° · 49%` (one decimal, `%` integer) when both averages are non-null, and a chip `high temp: {rooms}` with a level-colored dot when temp alarms are active.

- [ ] **Step 1: Write failing tests** — extend `rules.test.ts`: `parseWhen("hotter than 28°")` → `{condition: "temp_gt", minutes: null, degrees: 28}` (add `degrees` to `ParsedWhen`), `whenString("temp_gt", null, null, 28.5)` → `hotter than 28.5°`. New `RoomTile.test.tsx`: renders `142 lx` when lux present; renders nothing extra when absent; renders the level badge when an active temp alarm for the room is passed.
- [ ] **Step 2: Run to verify failure** — `cd ui && npm run test -- rules RoomTile` → FAIL.
- [ ] **Step 3: Implement** per Interfaces. Keep it subtle: `text-xs text-muted-foreground` for lx and averages; chip is a `Badge variant="outline"`-style muted span, no `role="alert"`.
- [ ] **Step 4: Run ui suite + typecheck** — `cd ui && npm run test && npm run typecheck` → pass.
- [ ] **Step 5: Commit** — `git add ui/src && git commit -m "feat: show lux, averages and high-temp indicator on the dashboard"`.

---

### Task 3: UI — native settings editor replacing the legacy mount

**Files:**
- Create: `ui/src/components/Settings.tsx` (sections: Rooms & sensors, Rules, Levels, Multi-person, Recipients; loads `GET /config` + `GET /sensors`, saves `POST /config`)
- Modify: `ui/src/rules.ts` (`degrees` through `RuleForm`, `validateForm` (>0), `configToForm`, `formToConfig`)
- Modify: `ui/src/App.tsx` (mount `<Settings />` instead of `LegacyConfigEditor`; delete the legacy component)
- Modify: `ui/index.html` (drop the inline `import "../card/config-editor.js"` module script)
- Test: `ui/src/components/Settings.test.tsx` (new)

**Interfaces:**
- Consumes: Task 2 `rules.ts` with `temp_gt` + `degrees`; existing `ui/src/api.ts` fetch helpers (match their signature — read the file first); native components in `ui/src/components/ui/`.
- Produces: `Settings` props: `{ configVersion: number | null; onSaved: (version: number) => void }` or self-contained with its own fetch — self-contained is fine (the tab is mounted conditionally); rule rows use condition `Select` with values `in_room_after` / `dwell_gt` / `present_still_gt` / `temp_gt` and a single value `Input` that switches between `HH:MM`, minutes and degrees.

- [ ] **Step 1: Write failing test** — `Settings.test.tsx` with `fetch` mocked (GET `/config` returns a small config incl. a `hotter than 28°` rule; GET `/sensors` returns entities): renders section headings, the temp rule row shows `hotter than` + `28`, editing the threshold and clicking Save posts `POST /config` with `when: "hotter than 29°"` and the current `config_version`; a form with an invalid level blocks the save.
- [ ] **Step 2: Run to verify failure** — FAIL.
- [ ] **Step 3: Implement** `Settings.tsx` with native Card/Select/Input/Checkbox/Button/Badge/Separator/Separator-styled sections; on 409 refetch config; on 400 show the daemon error inline; after 200 call the refresh callback so the dashboard sees new `config_version`. Update `rules.ts` for degrees. Remove `LegacyConfigEditor` + inline import.
- [ ] **Step 4: Run ui suite + typecheck + build** — `cd ui && npm run test && npm run typecheck && npm run build` → pass; `App.test.tsx` (tab ids/panes) and `Banner.test.tsx` stay green.
- [ ] **Step 5: Commit** — `git add ui && git commit -m "feat: native settings editor replaces the legacy config editor"`.

---

### Task 4: Whole-branch verification and PR update

- [ ] **Step 1:** `python -m pytest tests/ -q`, `node --test tests/card.test.js tests/card-config.test.js`, `cd ui && npm run test && npm run typecheck && npm run build` — all green.
- [ ] **Step 2:** Restart dev daemon (`python -m homealarm --config config.dev.yaml --ui-dir ui/dist`), visual check in dark mode: header averages/lx/chips, Settings tab native editor save round-trip against the real HA.
- [ ] **Step 3:** Push branch; PR #11 updates automatically; `gh pr checks 11 --watch` → all green.