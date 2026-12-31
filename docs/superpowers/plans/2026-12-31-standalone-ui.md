# Standalone UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Serve a React + TypeScript + Vite app as the daemon's main page (Dashboard-tab parity with the Lovelace card, legacy config editor in Settings), while the card keeps working untouched.

**Architecture:** New `ui/` package builds to `ui/dist`; the daemon serves it at `/` when `ui/dist/index.html` exists (token injected server-side via `__API_TOKEN__`, page-relative assets for HA ingress), falling back to today's `INDEX_HTML`. The old page moves to `/classic`. Static assets are served by a new `_serve_ui` handler with a traversal guard. Add-on image builds the UI in a node stage and copies `ui/dist`; CI gains a UI job.

**Tech Stack:** Python 3.12 stdlib daemon (pytest), React 19 + TypeScript + Vite (vitest), node --test for the untouched card, hadolint/shellcheck/yamllint.

**Spec:** `docs/superpowers/specs/2026-12-31-standalone-ui-design.md`

## Global Constraints

- Tests: `python -m pytest tests/ -v`, `node --test tests/card.test.js tests/card-config.test.js` (both must pass after every task), plus the new `cd ui && npm run typecheck && npm test && npm run build`.
- No new Python dependencies; daemon stays stdlib + PyYAML.
- No runtime CDN/external network dependencies — everything ships in the image or working tree.
- Never commit `ui/node_modules/` or `ui/dist/` (gitignored).
- Keep the 409 refetch-and-retry-once-then-revert write logic; keep `/card/*`, `/state`, `/timeline`, `/config`, `/sensors`, POST `/rules`, `/config` byte-for-byte compatible.
- Dark mode via `prefers-color-scheme`; single column under 600px; no emojis in UI copy.
- HA ingress: the page lives at `/<slug>/` — all asset and fetch URLs must be page-relative (`base: "./"`).
- Node 24 in CI; add-on `config.yaml` manifest unchanged; never bump versions or create tags.

## Review Focus

- **Fresh clone, no `npm ci`:** daemon must still serve the old `INDEX_HTML` at `/` — pinned by Task 1's fallback test (existing `test_index_route_serves_full_dashboard` covers this).
- **Path traversal on `/assets/`:** `/assets/../config.yaml`, encoded variants (`%2e%2e`), and absolute escapes must all be 404, never leak file contents — pinned by Task 1's traversal tests.
- **Token injection:** `__API_TOKEN__` must never appear in served HTML or build output; the placeholder survives `vite build` into `dist/index.html` — pinned by Task 2 (build test) and Task 4 (serving test).
- **Ingress-relative URLs:** built asset references must be relative (`./assets/...`), not absolute `/assets/...`, or the add-on page breaks under ingress — pinned by Task 2's build-output test.
- **Legacy editor still works from the React page:** Settings tab mounts `<homealarm-config>` loaded from `/card/` with token + api_base set — pinned by Task 3 (vitest mount test) and manual check in Task 5.
- **Polling parity:** every 10 s one `Promise.all` of `/state`, `/timeline?day=<today>`, `/config`; a failed poll shows the plain error line, not a blank page — pinned by Task 3 (hook tests with mocked fetch).

---

### Task 1: Daemon serves the UI dir (with fallback and traversal guard)

**Files:**
- Modify: `homealarm/api.py` (`ApiServer.__init__`, `_serve_index`, new `_serve_ui`, `do_GET` routing, `serve()`)
- Modify: `homealarm/__main__.py` (`_parse_args`, wiring in `main()`)
- Test: `tests/test_api.py` (new tests; reuse the existing `env` fixture pattern)

**Interfaces:**
- Consumes: existing `serve(api_host, api_port, token, store, config, tracker, *, config_path=None, ha=None, card_dir=None)` and `_ApiHandler.do_GET` routing.
- Produces: `serve(..., ui_dir=None)` keyword; when `ui_dir` is set and `<ui_dir>/index.html` exists, `GET /` serves it with `__API_TOKEN__` substituted, `GET /classic` serves the old `INDEX_HTML`, and unknown non-API GETs resolve files under `ui_dir` with a traversal guard (404 JSON otherwise). When `ui_dir` is None or `index.html` missing, behaviour is exactly today's.

- [ ] **Step 1: Write the failing tests** in `tests/test_api.py`, mirroring the existing `env` fixture but passing `ui_dir=tmp_path / "ui"` with a minimal fake dist (`index.html` containing `__API_TOKEN__` and `<div id="root">`, plus `assets/app.js`):

```python
def test_ui_dir_serves_index_with_token(env_ui):
    status, html = _get_text(env_ui.base + "/")   # helper: GET returning (status, text)
    assert status == 200
    assert "tok" in html and "__API_TOKEN__" not in html

def test_ui_dir_falls_back_to_index_html_when_no_dist(tmp_path):
    # serve() with ui_dir pointing at an empty dir -> old INDEX_HTML page
    ...

def test_ui_dir_serves_assets_with_content_types(env_ui):
    status, body = _get_text(env_ui.base + "/assets/app.js")
    assert status == 200 and "javascript" in content_type

def test_ui_dir_blocks_traversal(env_ui):
    for path in ["/assets/../config.yaml", "/assets/%2e%2e/config.yaml"]:
        assert _get_text(env_ui.base + path)[0] == 404

def test_classic_route_serves_old_page(env_ui):
    status, html = _get_text(env_ui.base + "/classic")
    assert "<homealarm-card>" in html and "prefers-color-scheme: dark" in html
```

Also add a `--ui-dir` argparse test if one fits the existing style (check `tests/test_main.py` conventions first; skip if none exists — the wiring is covered by Task 5's smoke).

- [ ] **Step 2: Run to verify failure** — `python -m pytest tests/test_api.py -v -k ui_dir or classic`; expect FAIL (`serve()` takes no `ui_dir`).
- [ ] **Step 3: Implement.** In `homealarm/api.py`: add `ui_dir=None` keyword to `ApiServer.__init__` and `serve()`; store as `self.ui_dir`. In `do_GET`, before the 404 fallthrough: `elif path == "/classic": self._serve_index()` and, when `self.server.ui_dir` is set with an existing `index.html`, route `/` to `_serve_ui("index.html")` and any other unmatched GET to `_serve_ui(path.lstrip("/"))`. `_serve_ui(rel)`: resolve `(ui_dir / rel).resolve()`, require the resolved path to be under `ui_dir.resolve()` (reject otherwise → 404 JSON), serve with content types `.js`→`application/javascript`, `.css`→`text/css`, `.html`→`text/html; charset=utf-8`, `.svg`→`image/svg+xml`, `.png`→`image/png`, `.woff2`→`font/woff2`; `index.html` gets the `__API_TOKEN__` substitution like `_serve_index`. Keep CORS headers as today. In `homealarm/__main__.py`: add `--ui-dir` argparse option (default None) and pass `ui_dir=args.ui_dir or default` where default is `Path.cwd() / "ui" / "dist"` if `(Path.cwd() / "ui" / "dist" / "index.html").exists()` else None — computed in `main()` next to the existing `card_dir` line.
- [ ] **Step 4: Run tests** — new tests PASS; full `python -m pytest tests/ -v` PASS (existing index/card tests untouched).
- [ ] **Step 5: Commit** on the feature branch: `git add homealarm/api.py homealarm/__main__.py tests/test_api.py && git commit -m "Serve built UI from ui/dist with fallback and traversal guard"`.

---

### Task 2: Scaffold the React app (`ui/`) — builds, typechecks, tests run

**Files:**
- Create: `ui/package.json`, `ui/tsconfig.json`, `ui/vite.config.ts`, `ui/index.html`, `ui/src/main.tsx`, `ui/src/App.tsx`, `ui/src/styles.css`
- Create: `ui/.gitignore` (node_modules, dist) and add `ui/dist/` to root `.gitignore`
- Modify: `.dockerignore` (add `ui/node_modules`, `ui/dist`)
- Test: `ui/src/App.test.tsx` (first vitest test)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: `npm run build` → `ui/dist/index.html` with relative asset URLs and the literal `__API_TOKEN__` intact; `window.__HOMEALARM_TOKEN__: string` global (declared in `ui/src/globals.d.ts`); `<App />` component rendering tab shell (Dashboard / Settings panes) — Tasks 3–4 build on these.

- [ ] **Step 1: Scaffold.** `cd ui && npm init -y`, then install: deps `react react-dom`; dev `typescript vite @vitejs/plugin-react vitest @testing-library/react @testing-library/jest-dom jsdom @types/react @types/react-dom`. Scripts: `"build": "tsc --noEmit && vite build"`, `"typecheck": "tsc --noEmit"`, `"test": "vitest run"`, `"watch": "vite build --watch"`. `vite.config.ts`: `base: "./"`, plugin-react, `test: { environment: "jsdom", setupFiles: [...] }` (vitest config inline in the same file). `tsconfig.json`: strict, `jsx: "react-jsx"`, `types: ["vitest/globals"]`.
- [ ] **Step 2: `ui/index.html`** — minimal shell: `<div id="root">`, an inline script defining `window.__HOMEALARM_TOKEN__ = "__API_TOKEN__";` (the daemon substitutes this exact placeholder), and `<script type="module" src="/src/main.tsx">`. The legacy editor loads later via a dynamic import from React (Task 3), not here.
- [ ] **Step 3: Write the failing test** `ui/src/App.test.tsx`: renders `<App />`, asserts both tab buttons ("Dashboard", "Settings") exist and the dashboard pane is visible by default.
- [ ] **Step 4: Run to verify failure** — `cd ui && npm test`; expect FAIL (no App yet).
- [ ] **Step 5: Implement `main.tsx` + `App.tsx`** — `createRoot` mount; `App` renders the two tabs with local state switching panes, mirroring today's `INDEX_HTML` tab logic (Dashboard pane empty placeholder for now, Settings pane empty placeholder). Port the page tokens from `INDEX_HTML`'s `<style>` into `styles.css` including the dark-mode block and `color-scheme: light dark`.
- [ ] **Step 6: Run tests + build** — `npm test` PASS; `npm run build` PASS. Verify build output: `grep -c "__API_TOKEN__" dist/index.html` → 1; asset references start with `./assets/` not `/assets/` (`grep 'src="./assets' dist/index.html`).
- [ ] **Step 7: Commit** — `git add ui .gitignore .dockerignore && git commit -m "Scaffold React UI app (vite, vitest, token placeholder)"`.

---

### Task 3: Typed API client + polling hook (pure logic, fully tested)

**Files:**
- Create: `ui/src/types.ts`, `ui/src/api.ts`, `ui/src/format.ts`, `ui/src/rules.ts`, `ui/src/hooks/usePollingData.ts`
- Test: `ui/src/api.test.ts`, `ui/src/format.test.ts`, `ui/src/rules.test.ts`, `ui/src/hooks/usePollingData.test.tsx`

**Interfaces:**
- Consumes: `window.__HOMEALARM_TOKEN__` (Task 2).
- Produces: types `StatePayload`, `TimelinePayload`, `ConfigPayload`, `Rule`, `RoomInfo`, `SensorInfo`, `TimelineEvent` mirroring the daemon's exact JSON (see spec §Architecture and `homealarm/api.py::state/timeline/config_payload`); `fetchJson(path)`, `postJson(path, body)`; `usePollingData(intervalMs = 10_000)` returning `{ state, timeline, config, configVersion, error, refresh }`; pure rule/config logic ported from the card: `format.ts` (`filterEvents`, `peopleHome`, `formatDuration`, `formatSince`) and `rules.ts` (`parseWhen(when) -> {condition, time, minutes}`, `whenString(condition, time, minutes) -> string`, plus `configToForm`/`formToConfig`/`validateForm` ported from `card/config-helpers.js` — the legacy editor does not use them yet, but phase 2 and the room-panel rule forms do). Task 4's components consume these.

- [ ] **Step 1: Write failing tests.** `api.test.ts`: mock `fetch`; assert `postJson` sends `Authorization: Bearer <token>` and JSON body; assert non-ok responses reject with the server's `error` message. `usePollingData.test.tsx`: mock fetch to return fixed `/state`, `/timeline?day=…`, `/config` payloads; render hook via a test component with fake timers; assert one poll fires all three URLs together, state/timeline/config land in the result, and a rejected fetch sets `error` (plain string) while keeping previous data. Port the pure helpers from `card/helpers.js` into `ui/src/format.ts` (`filterEvents`, `peopleHome`, `formatDuration`, `formatSince`) and the rule/config logic from `card/homealarm-card.js` (`parseWhen`, `whenString`) plus `card/config-helpers.js` (`configToForm`, `formToConfig`, `validateForm`) into `ui/src/rules.ts`; tests copied from `tests/card.test.js` and `tests/card-config.test.js` values (`formatDuration(62*60_000) === "62m"`, `formatSince("2026-12-28T23:30:00", now) === "12-28 23:30"`, `parseWhen("after 09:30")` → `{condition: "in_room_after", time: "09:30", minutes: null}`, etc.).
- [ ] **Step 2: Run to verify failure** — `npm test`; expect FAIL.
- [ ] **Step 3: Implement** the three modules per the interfaces above. Polling mirrors `card/homealarm-card.js::_poll` exactly: `Promise.all` of the three GETs, page-relative URLs (`location.pathname` base like the card's `_url`), 1 s tick left to components (not this hook).
- [ ] **Step 4: Run tests** — `npm test` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Add typed API client, polling hook, and ported format helpers"`.

---

### Task 4: Dashboard components (full card parity) + Settings legacy mount

**Files:**
- Create: `ui/src/components/Banner.tsx`, `RoomGrid.tsx`, `RoomTile.tsx`, `RoomPanel.tsx`, `RuleRow.tsx`, `Timeline.tsx`, `Filters.tsx`
- Modify: `ui/src/App.tsx` (wire hook + components; Settings pane mounts `<homealarm-config>` from `/card/config-editor.js`)
- Test: component tests in `ui/src/components/*.test.tsx`

**Interfaces:**
- Consumes: Task 3's `usePollingData`, types, format helpers; the daemon API unchanged.
- Produces: the complete Dashboard tab (multi-person banner with `peopleHome`, empty-state hint "No sensors configured yet — open Settings to add them.", room grid with severity-colored borders/dots/zone chips/current+muted states, expandable room panels with rule edit/remove + add-rule via POST `/rules` and whole-config POST `/config` using the 409 retry helper from `api.ts`, timeline with room/severity/alarms-only filters, alarm-history section, plain error line on fetch failure) — behaviour must match `card/homealarm-card.js` feature-for-feature per spec Goals.

- [ ] **Step 1: Write failing tests** per component group, using the fixture payloads from Task 3's tests: banner shows "N people home — alarms paused" when `multi_person`; grid renders one tile per discovered room with correct dot colour per occupancy and severity border; rule edit posts `/rules` with `{room, rule: index, fields, config_version}` and on mocked 409 refetches then retries once, then shows "edit rejected: config changed again" on the second 409 (mirror `card/homealarm-card.js::_write` semantics); timeline filters drop non-alarms when a severity filter is active; error line appears when fetch rejects.
- [ ] **Step 2: Run to verify failure** — `npm test`.
- [ ] **Step 3: Implement** components reading the card's render methods as the behaviour spec (`_render`, `_renderNowLine`, `_renderGridPane`, `_renderTile`, `_renderRoomPanel`, `_renderRuleRow`, `_renderTimelinePane`, `_renderTimelineRow` in `card/homealarm-card.js`). Port CSS from the card's `<style>` block into `ui/src/styles.css` (container query single column under 600px). Settings pane: dynamic `import(/* @vite-ignore */ base + "card/config-editor.js")` guarded so a missing file only logs, then render `<homealarm-config>` and call `setConfig({ token, api_base })` exactly like today's `INDEX_HTML`.
- [ ] **Step 4: Run tests + typecheck** — `npm test && npm run typecheck` PASS.
- [ ] **Step 5: Commit** — `git commit -m "Add dashboard components with card parity and legacy config editor mount"`.

---

### Task 5: Add-on image, CI, docs

**Files:**
- Modify: `Dockerfile` (multi-stage), `.github/workflows/ci.yml` (new `ui` job), `run.sh` (`--ui-dir /app/ui/dist`), `docs/dev-loop.md`, `AGENTS.md`, `README.md` (UI section)
- Test: existing CI commands locally + docker build smoke

**Interfaces:**
- Consumes: Tasks 1–4 outputs.
- Produces: add-on image containing the built UI; CI green with the new job; docs describing the new dev loop.

- [ ] **Step 1: Dockerfile** — stage 1 `FROM node:24-alpine AS ui`: `WORKDIR /ui`, copy `ui/package.json ui/package-lock.json`, `npm ci`, copy `ui/`, `RUN npm run build`. Stage 2 (current python image): add `COPY --from=ui /ui/dist /app/ui/dist` and keep everything else; update the comment block. hadolint must pass (`hadolint Dockerfile`).
- [ ] **Step 2: run.sh** — append `--ui-dir /app/ui/dist` to the exec line (the flag's default logic already handles absence). shellcheck must pass.
- [ ] **Step 3: CI** — new job `ui`: setup-node 24 with npm cache, working-directory `ui`, steps `npm ci`, `npm run typecheck`, `npm test`, `npm run build`. Keep all existing jobs unchanged; the docker-build job exercises the multi-stage image automatically.
- [ ] **Step 4: Local verification** — from repo root: `python -m pytest tests/ -v` PASS, `node --test tests/card.test.js tests/card-config.test.js` PASS, `cd ui && npm ci && npm run typecheck && npm test && npm run build` PASS, `docker build -t homealarm:ui .` builds and `docker run` + `curl /state` 200 plus `curl /` returns the React shell with token injected.
- [ ] **Step 5: Docs** — update `docs/dev-loop.md` (new tier: one-time `npm ci && npm run build`, then `npm run watch` + refresh; old card loop still documented), `AGENTS.md` (Tests section gains the UI commands; dev-loop pointer), `README.md` (standalone UI mention). No emojis.
- [ ] **Step 6: Commit** — `git add Dockerfile run.sh .github/workflows/ci.yml docs/dev-loop.md AGENTS.md README.md && git commit -m "Build UI into the add-on image; CI job and docs for the React app"`.

---

### Task 6: Branch close-out — issue, PR, review

**Files:** none (process task)

- [ ] **Step 1:** Open an issue describing the standalone UI work (`gh issue create`) if one does not already exist; reference it from the PR.
- [ ] **Step 2:** Push `feat/standalone-ui` and open a PR with `gh pr create`: what changed, why (link spec + this plan), how tested (paste pytest/node/vitest/docker output), `Closes #N`. Never merge; never bump versions.