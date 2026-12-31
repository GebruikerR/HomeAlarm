# Standalone UI design — React app served by the daemon

**Date:** 2026-12-31
**Status:** draft, awaiting approval
**Supersedes:** the "no framework, no build step" constraint in
`docs/superpowers/plans/2026-12-30-dashboard-redesign.md` (owner decision,
2026-12-31 conversation). Everything else in that plan (409 retry logic,
dark mode, container-query responsiveness, no emojis) still stands.

## Intent and why

The owner wants the Home Alarm UI to work and feel like the other tools in
this space — Zigbee2MQTT, Frigate, Uptime Kuma — i.e. a real standalone web
application, not a Lovelace card. The current UI is ~2,200 lines of
hand-rolled vanilla JS (`card/`): manual `_el()`/`innerHTML` DOM building,
manual re-render orchestration, a 1,033-line hand-rolled form editor. The
owner chose to move to an app-style UI and keep the existing Lovelace card
working during the transition.

## Research summary (evidence for the choice)

Verified 2026-12-31 from each project's `package.json` / npm registry:

**Standalone dashboards** (own the whole page):

| Project | Stack |
|---|---|
| Zigbee2MQTT | React 18/19 + TS + Vite |
| Frigate | React 19 + TS + Vite |
| Grafana | React 19 + TS + webpack |
| Uptime Kuma | Vue 3 + TS + Vite |
| Mealie | Vue 3 + Nuxt + Vuetify |

**HA Lovelace cards** (plugins into HA's frontend): HA frontend itself and
every top card checked (mini-graph-card, apexcharts-card,
xiaomi-vacuum-map-card, card-mod, scheduler-card, Helios) use **Lit**.
This is why the card category and the app category diverge — and why this
project is leaving the card category for its main UI.

Weekly npm downloads: React 280M, Preact 57M, Vue 24M, Solid 12.5M,
Svelte 10.5M, Lit 9M, Angular 6.8M.

## Approaches considered

1. **Stay on the Lovelace card (status quo).** Rejected: the owner wants an
   app-style UI; the card model caps what the UI can become.
2. **Lit application** (vendored ESM, no build step, or bundled). Lit is the
   HA-ecosystem answer and would still work, but its advantage (HA
   integration) no longer applies once the card is secondary; for a full
   app the owner would hand-roll router/forms/state that React provides.
   Rejected in favour of the ecosystem pick.
3. **Standalone React + TypeScript + Vite app served by the daemon**, card
   kept during transition. **Chosen by the owner.** React is what the three
   closest comparable tools (Zigbee2MQTT, Frigate, Grafana) converged on;
   its widget ecosystem matches this project's needs exactly
   (react-hook-form for the config editor, react-window/react-table for the
   timeline, recharts/apexcharts-react for future graphs, Mantine/shadcn-ui
   if a component library is ever wanted).

Owner decisions from the conversation:

- **Framework: React + TypeScript + Vite** (over Vue 3, Svelte 5, Lit).
- **The existing Lovelace card stays working during the transition**; it is
  not removed by this project.

## Goals

- A React app (`ui/`) that serves as the daemon's main page: what HA ingress
  opens and what `http://localhost:8300/` shows.
- Feature parity with the card's **Dashboard** tab: stale/offline banner,
  room grid with presence dots and zones, per-room rules with editing
  (POST /rules), activity timeline with day picker and filters.
- The **Settings** (config editor) tab works from day one by mounting the
  existing `homealarm-config` custom element (served at `/card/`) inside the
  React page — full parity with zero porting work during transition.
- Typed API client and models (the daemon's config API has versioned writes
  and 409-conflict semantics; TS catches a class of bugs hand-rolled JS
  cannot).
- Dev loop stays fast: one build, then edit + watch + refresh (see below).
- Add-on image builds the UI at image-build time (multi-stage Dockerfile);
  CI gains a UI job and stays green.
- The Lovelace card keeps working untouched (resources, `/card/` serving,
  www copy in `run.sh` all unchanged).

## Non-goals

- Removing or changing the Lovelace card (a later, separate decision).
- Any change to the daemon's HTTP API shape, auth, or polling behaviour.
- Any change to the daemon config format (install-critical; see
  `docs/operations.md` §Config compatibility).
- Real-time push (SSE/WebSocket) — the app polls like the card does today.
- i18n, mobile app, multiple pages/routing beyond the two tabs.
- Version bumps, tags, releases (always the owner's decision).

## Anti-goals

- No new Python dependencies (the daemon stays stdlib + PyYAML).
- No runtime CDN or external network dependencies (HA may be offline);
  everything ships in the image / working tree.
- No committing of build output (`ui/dist/`) or `ui/node_modules/` to git.
- Do not break: existing pytest suite, `node --test` card tests, hadolint,
  shellcheck, yamllint, the docker-build smoke test, or first boot with an
  empty config (the adopted-sensors behaviour from the 2026-12-30 plan).

## Constraints

- **HA ingress:** the page lives at `/<slug>/`, so all fetches and asset
  URLs must be page-relative (today's cards derive a base from
  `location.pathname`; Vite must build with `base: "./"`).
- **Token injection:** POST endpoints require the bearer token; the daemon
  injects it server-side into the served HTML today (`__API_TOKEN__`
  placeholder in `INDEX_HTML`). The new page keeps exactly this mechanism —
  no token in the repo, no token in build output.
- **Daemon is stdlib-only** (`ThreadingHTTPServer` + `BaseHTTPRequestHandler`
  in `homealarm/api.py`); static file serving extends the existing
  `_serve_card` pattern (path-traversal guard required).
- **Backwards-compatible serving:** if `ui/dist` does not exist (fresh clone,
  no `npm ci` yet), the daemon must still serve the old `INDEX_HTML` page —
  the repo keeps working with zero Node tooling.
- Node 24 in CI (existing convention); Python 3.12 image; add-on
  `config.yaml` manifest unchanged.
- Review focus carried over from the 2026-12-30 plan: dark mode via
  `prefers-color-scheme` (ingress injects no CSS variables), single column
  under 600px, 409 refetch-and-retry-once-then-revert logic preserved, no
  emojis in UI copy.

## Architecture

### Layout

```
ui/                     new: the React app (own package.json, committed lockfile)
  package.json          react, react-dom; dev: typescript, vite, @vitejs/plugin-react, vitest, @types/*
  vite.config.ts        base: "./", outDir dist, vitest config
  index.html            shell; inline script defining window.__HOMEALARM_TOKEN__ = "__API_TOKEN__";
                        module script loading /card/config-editor.js (transition: legacy Settings tab)
  src/
    main.tsx, App.tsx   tabs: Dashboard (React) / Settings (legacy element mount)
    api.ts              typed fetch client (state, timeline, config, sensors, rules; token for POSTs;
                        409 refetch-and-retry helper shared with the editor port)
    types.ts            State, Room, Rule, TimelineEvent, Config models mirroring the daemon payloads
    hooks/              usePoll(interval) etc.
    components/         Banner, RoomGrid, RoomTile, RulesList, Timeline, Filters, ...
    styles.css          ported card tokens (LEVEL_COLORS, dark-mode vars, container queries)
  dist/                 build output — gitignored; served by the daemon
```

Phase 2 adds `react-hook-form` and a React `ConfigEditor` replacing the
legacy mount. (Library adoption is per-feature, not up front.)

### Daemon serving (`homealarm/api.py`, `homealarm/__main__.py`)

- New `--ui-dir PATH` flag. Default behaviour: if `ui/dist/index.html`
  exists relative to the working directory, serve it; otherwise fall back to
  today's `INDEX_HTML` (keeps fresh clones working).
- Routing when a UI dir is active:
  - `GET /` → `ui/dist/index.html` with `__API_TOKEN__` substituted.
  - `GET /assets/<file>` (and any other non-API, non-`/card/` GET) → file
    lookup under the UI dir with a resolve-and-prefix traversal guard and
    correct content types (`.js`, `.css`, `.html`, `.svg`, `.png`, `.woff2`);
    unknown paths → 404 JSON as today.
  - `GET /classic` → the old `INDEX_HTML` page (transition escape hatch;
    removed whenever the card is eventually dropped).
  - `GET /card/*`, `/state`, `/timeline`, `/config`, `/sensors` and
    `POST /rules`, `/config` → **unchanged**.
- The add-on's `run.sh` passes `--ui-dir /app/ui/dist`.

### React app behaviour

- **Data:** poll `GET /state` every 10 s (the card's current default) plus a
  1 s tick for dwell/"since" labels; fetch `/timeline?day=` on demand.
  All fetches page-relative (ingress-safe). Token from
  `window.__HOMEALARM_TOKEN__` for POSTs.
- **Settings tab (transition):** `index.html` loads
  `<base>/card/config-editor.js` as a module script (exactly how
  `INDEX_HTML` does it today); the tab renders the `<homealarm-config>`
  element and calls `setConfig({ token, api_base })` like today's page.
  This keeps the battle-tested 409/retry editor alive while the dashboard
  is ported.
- **Styling:** port the card's CSS (tiles, zones, rule rows, timeline,
  filters) and `INDEX_HTML`'s page tokens; dark mode via
  `prefers-color-scheme`; container query single column under 600px; no
  component library in phase 1.

### Add-on image (`Dockerfile`, `.dockerignore`)

- Multi-stage: `node:24-alpine` stage runs `npm ci && npm run build` in
  `ui/`; final `python:3.12-slim` stage copies `ui/dist` to `/app/ui/dist`
  alongside the existing `homealarm/`, `card/`, `run.sh`.
- `.dockerignore`: add `ui/node_modules`, `ui/dist`.
- `run.sh` logic otherwise unchanged (the card www copy stays — the card is
  kept during transition). `config.yaml` manifest unchanged, version
  untouched.

### Dev loop (update `docs/dev-loop.md` and `AGENTS.md`)

- One-time: `cd ui && npm ci && npm run build`.
- Start the daemon from the repo root as today (`python -m homealarm
  --config config.dev.yaml`); it picks up `ui/dist` automatically.
- Iterate: `npm run watch` (vite build --watch) in `ui/` + browser refresh —
  same "edit and refresh" feel as the card loop, with type-checking in the
  build. (Vite dev server + HMR with API proxy is a possible later upgrade;
  deliberately out of scope now — it would need a second token path for dev.)
- The old card loop (`card/*.js` + refresh) keeps working unchanged.

### CI (`.github/workflows/ci.yml`)

- New job `ui`: setup-node 24 → `npm ci` in `ui/` → `npm run typecheck`
  (`tsc --noEmit`) → `npm test` (vitest run) → `npm run build`.
- Existing jobs unchanged; the docker-build job exercises the multi-stage
  Dockerfile automatically; hadolint must stay happy with the new stages.

### Tests

- **vitest** (new): port the pure-logic tests from `tests/card.test.js`
  (when-string parse/format, `formatDuration`, `formatSince`, `peopleHome`,
  `filterEvents`) against the React-side modules; unit tests for the 409
  retry helper with a mocked fetch. The card keeps its own `node --test`
  suite until it is dropped.
- **pytest** (extend `tests/test_api.py`): UI dir serving — token injection
  into `/`, asset content types, traversal guard (e.g. `/assets/../../etc`
  rejected), fallback to `INDEX_HTML` when no dist, `/classic` still served.
  Reuse `tests/fake_ha.py` if an end-to-end pass is wanted.

## Phasing

1. **Phase 1 (this project):** `ui/` scaffold + daemon serving + Dockerfile
   + CI + docs; Dashboard-tab parity (banner, room grid, rules with editing,
   timeline, filters); legacy config editor mounted in the Settings tab.
2. **Phase 2 (follow-up PR):** React config editor (react-hook-form,
   validation, 409 retry port), removing the legacy mount.
3. **Phase 3 (owner decision, later):** drop the Lovelace card (resources,
   `/card/` serving, www copy, `/classic`).

## Left to the builder

- Component decomposition and file layout inside `ui/src/` beyond the
  sketch above.
- Exact polling constants and where they live (mirror the card's
  `refresh: 10` default).
- CSS organisation (single ported stylesheet vs. per-component) — a single
  global stylesheet mirroring today's CSS is the suggestion.
- Wiring details of `--ui-dir` in `__main__.py` (argparse plumbing) and the
  `run.sh` exec line.
- Vite/vitest/tsconfig specifics, lint setup (eslint/prettier optional —
  typecheck + vitest are the required gates).
- Naming of the `/classic` route and the exact traversal-guard implementation.

## Open questions for the owner

- None blocking. Phase 1/2/3 split and the legacy-editor-in-Settings-tab
  transition are proposals in this doc; the owner can override at approval.