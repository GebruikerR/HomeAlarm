# Standalone UI design — React app served by the daemon

**Date:** 2026-12-31
**Status:** draft, awaiting approval (updated 2026-12-31: shadcn/ui decision folded in)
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

**Component libraries** (checked 2026-12-31 to standardize the whole
interface on one component set): **shadcn/ui** — a copy-paste component
set generated into the repo as source (Radix primitives + Tailwind +
lucide icons), so there is no runtime CDN and no external CSS framework
dependency; it fits the "everything ships in the image" anti-goal. MUI
and Chakra also checked: full framework-grade libraries, heavier, more
opinionated design language, and they ship prebuilt bundles with their own
theming layers on top of React. shadcn is the current standard for
Vite + React dashboards and is the owner's pick.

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
   (react-hook-form optional for the config editor, react-window/react-table for the
   timeline, recharts/apexcharts-react for future graphs, and shadcn/ui as
   the standardizing component library — chosen).

Owner decisions from the conversation:

- **Framework: React + TypeScript + Vite** (over Vue 3, Svelte 5, Lit).
- **Component library: shadcn/ui** (over MUI, Chakra, vendored web
  components) — the owner asked for a component library to standardize
  the interface; shadcn was the pick.
- **The existing Lovelace card stays working, fully as-is, during the
  transition**; it is not touched or removed by this project.

## Goals

- A React app (`ui/`) that serves as the daemon's main page: what HA ingress
  opens and what `http://localhost:8300/` shows.
- Feature parity with the card's **Dashboard** tab, ported in full:
  multi-person banner ("N people home — alarms paused"), empty-state
  hint, room grid with severity-colored borders, presence dots, zone
  chips and current/muted states, expandable room panels (rule
  edit/remove and add-rule via POST /config, per-room "Today in this
  room" history), timeline with room/severity/alarms-only filters,
  alarm-history section, and the plain error line on fetch failure.
  Pure parity, no net-new features (builder-check call): a timeline
  day picker — the API already supports `?day=` — and an offline
  banner are deferred as possible later enhancements.
- The **Settings** (config editor) tab works from day one by mounting the
  existing `homealarm-config` custom element (served at `/card/`) inside the
  React page — full parity with zero porting work during transition.
- Typed API client and models (the daemon's config API has versioned writes
  and 409-conflict semantics; TS catches a class of bugs hand-rolled JS
  cannot).
- A standardized, theme-consistent interface: every control in the app is
  a shadcn/ui primitive (Tabs, Button, Card, Badge, Input, Select, Switch,
  Checkbox, Dialog, Alert, Tooltip, Separator) on Tailwind — no
  hand-rolled buttons, inputs, chips or panels; alarm-level colors extend
  the shadcn theme token set.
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
  package.json          runtime: react, react-dom, shadcn component deps
                        (@radix-ui/*, lucide-react, clsx, tailwind-merge);
                        dev: typescript, vite, @vitejs/plugin-react,
                        tailwindcss + @tailwindcss/vite, vitest, @types/*
  vite.config.ts        base: "./", outDir dist, @tailwindcss/vite plugin, vitest config
  index.html            shell; inline script defining window.__HOMEALARM_TOKEN__ = "__API_TOKEN__";
                        module script loading /card/config-editor.js (transition: legacy Settings tab)
  src/
    main.tsx, App.tsx   app shell: shadcn Tabs (Dashboard / Settings), header, theme
    api.ts              typed fetch client (state, timeline, config, sensors, rules; token for POSTs;
                        409 refetch-and-retry helper shared with the editor port)
    types.ts            State, Room, Rule, TimelineEvent, Config models mirroring the daemon payloads
    hooks/              usePoll(interval) etc.
    components/ui/      shadcn primitives generated once into the repo:
                        button, tabs, card, badge, input, label, select, switch,
                        checkbox, dialog, alert, tooltip, separator, scroll-area,
                        skeleton (+ lib/utils.ts with the cn() helper)
    components/         Banner, RoomGrid, RoomTile, RulesList, Timeline, Filters, ...
                        composed from the ui/ primitives, never ad-hoc controls
    index.css           Tailwind v4 entry + shadcn theme tokens (light/dark variables,
                        level colors)
  dist/                 build output — gitignored; served by the daemon
```

Phase 2 replaces the legacy Settings mount with a React `ConfigEditor`
built from the same shadcn form components (Select, Switch, Input,
Label, Dialog), reusing the pure form model + validation already in
`card/config-helpers.js` (imported read-only into the build; the card
files themselves stay untouched — legacy but kept fully as-is until the
card is dropped in phase 3). react-hook-form is optional at that point;
plain React state plus the existing validators is the default.

### Daemon serving (`homealarm/api.py`, `homealarm/__main__.py`)

- New `--ui-dir PATH` flag (argparse key: `args.ui_dir`). Default: `None`. If set, check whether `<ui_dir>/index.html` exists and is a file; serve it with injected token. Otherwise fall back to `INDEX_HTML`.
- Routing when a UI dir is active:
  - `GET /` → the chosen `index.html` with `__API_TOKEN__` substituted.
  - Any other non-API, non-`/card/` GET → resolve the path under `ui_dir`:
    ```python
    def _resolve_safe(self, suffix: str) -> Path | None:
        """Return the safe, resolved path under ui_dir, or None if traversal attempted."""
        if not self.ui_dir:
            return None
        candidate = self.ui_dir / suffix.lstrip("/")
        resolved = candidate.resolve()
        if str(resolved).startswith(str(self.ui_dir.resolve())):
            return resolved
        return None
    ```
    Unknown paths → 404 JSON; valid paths get correct content-type (`.js` → `application/javascript`, `.css` → `text/css`, etc.).
  - `GET /classic` → legacy `INDEX_HTML`; removed when the card is dropped.
  - `GET /card/*`, API endpoints (`/state`, `/timeline`, `/config`, `/sensors`), and POST routes → unchanged.
- `run.sh` adds `--ui-dir /app/ui/dist` to the python exec line.

### React app behaviour

- **Data:** mirror the card's polling exactly — every 10 s (the card's
  `refresh` default), one `Promise.all` of `GET /state`,
  `GET /timeline?day=<today>`, and `GET /config` (the grid and rules
  need rooms/rules/levels, and the 409 flow needs a fresh
  `config_version`), plus a 1 s tick for dwell/"since" labels.
  All fetches page-relative (ingress-safe). Token from
  `window.__HOMEALARM_TOKEN__` for POSTs.
- **Standardized interface:** every control in the app shell and the
  Dashboard tab is a shadcn primitive (Tabs, Button, Card, Badge, Input,
  Select, Switch, Checkbox, Dialog, Alert, Tooltip, Separator); no
  hand-rolled buttons/inputs/chips. Alarm-level colors extend the shadcn
  theme token set.
- **Settings tab (transition):** `index.html` loads
  `<base>/card/config-editor.js` as a module script (exactly how
  `INDEX_HTML` does it today); the tab renders the `<homealarm-config>`
  element and calls `setConfig({ token, api_base })` like today's page.
  This keeps the battle-tested 409/retry editor alive while the dashboard
  is ported.
- **Styling:** Tailwind v4 (build-time only) + the shadcn theme: its
  light/dark CSS-variable token set, extended with the daemon's alarm
  level colors. Dark mode via `prefers-color-scheme` (ingress injects no
  CSS variables, so the media query is the only reliable switch); single
  column under 600px via Tailwind responsive utilities. The card's
  bespoke CSS is ported only where it encodes behaviour (severity
  colors, dot states), not layout.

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

- **vitest** (new): unit tests colocated in `ui/src/` alongside source:
  `ui/src/api.test.ts` (fetch client, 409 retry), `ui/src/utils.test.ts`
  (ported from `tests/card.test.js`: `whenString`, `formatDuration`,
  `formatSince`, `peopleHome`, `filterEvents`), `ui/src/hooks/usePoll.test.ts`.
  Test command: `npm test` (vitest run). The daemon tests (`tests/test_api.py`)
  are extended to verify UI-dir serving: traversal rejected, `/classic`
  fallback, content-type headers. No new pytest fixtures required; the existing
  `env` fixture passes `card_dir` but not `ui_dir`, so legacy `INDEX_HTML`
  is served automatically.
- **pytest:** add tests for UI serving (traversal guard, fallback, content-types).

## Phasing

1. **Phase 1 (this project):** `ui/` scaffold + daemon serving + Dockerfile
   + CI + docs; Dashboard-tab parity (banner, room grid, rules with editing,
   timeline, filters); legacy config editor mounted in the Settings tab.
2. **Phase 2 (follow-up PR):** React config editor built from the same
   shadcn form components (validation, 409 retry port; `card/
   config-helpers.js` reused read-only), removing the legacy mount.
3. **Phase 3 (owner decision, later):** drop the Lovelace card (resources,
   `/card/` serving, www copy, `/classic`).

## Left to the builder

- Component decomposition and file layout inside `ui/src/` beyond the
  sketch above.
- Polling interval: expose via `const POLL_INTERVAL = 10` in `ui/src/config.ts`; use `usePoll(POLL_INTERVAL)` hook with `Promise.all` batched fetch. Keep the 1s dwell-tick as `useTick(1000)` in Banner.
- Exact polling constants and where they live (mirror the card's
  `refresh: 10` default). See `ui/src/config.ts`.
- shadcn specifics: generate Button, Tabs, Card, Badge, Input, Label, Select,
  Switch, Checkbox, Dialog, Alert, Tooltip, Separator, ScrollArea, Skeleton;
  `components.json` sets `style: "shadcn", rtsx_path: "/src/components/ui"`.
- CSS / theme: extend shadcn's tokens with alarm level colors (`--level-normal`,
  `--level-urgent`, `--level-attention`; the card's `LEVEL_COLORS` are the
  reference). The React `levelColor(level)` helper looks up the CSS var.
- Wiring details of `--ui-dir` in `__main__.py`: `parser.add_argument("--ui-dir", dest="ui_dir", default=None)` → pass to `serve(ui_dir=args.ui_dir)` and store as `self.ui_dir` in `ApiServer`. `run.sh` append line.
- Vite/vitest/tsconfig specifics, lint setup (eslint/prettier optional —
  typecheck + vitest are the required gates).
- Naming of the `/classic` route and the exact traversal-guard implementation.

## Open questions for the owner

- None blocking. Phase 1/2/3 split and the legacy-editor-in-Settings-tab
  transition are proposals in this doc; the owner can override at approval.

## Builder check (2026-12-31)

A fresh reviewer cross-checked this doc against the code and raised two
points, both settled in the doc above:

1. **Phase-1 scope** — the original four-item feature list did not match
   the card in either direction. Settled: parity means the card's full
   Dashboard tab (enumerated in Goals). The day picker and offline banner
   from the first draft were net-new inventions with undefined behavior;
   they are deferred as enhancements (my call, owner can override).
2. **Polling scope** — the doc said state-only polling while also saying
   "mirror the card"; the card refreshes `/state` + `/timeline` +
   `/config` together every poll (`Promise.all`). Settled: the React app
   mirrors the card exactly (React app behaviour, Data).