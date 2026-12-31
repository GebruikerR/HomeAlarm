# React Standalone Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a modern React + TypeScript + Vite + shadcn/ui standalone dashboard (`ui/`) served by the Python daemon, replacing the legacy HTML page while preserving the existing Lovelace card fully as-is.

**Architecture:** A standalone React single-page application built with Vite (`base: "./"`, output in `ui/dist/`) and styled with Tailwind v4 + shadcn/ui primitives. The Python daemon serves `ui/dist/` at `/` when present (with server-side `__API_TOKEN__` injection and secure traversal-guarded asset serving), falls back to `INDEX_HTML` if `ui/dist/` is missing (for fresh clones), and serves the legacy page at `/classic`. The add-on Dockerfile compiles the UI in a multi-stage build.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind v4, shadcn/ui (Radix primitives + Lucide icons), Vitest, Python 3.12 daemon (stdlib `ThreadingHTTPServer`), Docker.

**Spec:** `docs/superpowers/specs/2026-12-31-standalone-ui-design.md`

## Global Constraints

- **No new Python dependencies:** Python backend remains stdlib + PyYAML.
- **No runtime CDN/external network deps:** Everything bundles into `ui/dist/` and ships in the container/repo.
- **Backwards compatible serving:** If `ui/dist/index.html` is missing, daemon serves legacy `INDEX_HTML`.
- **Ingress & Token security:** Page-relative asset URLs (`base: "./"`), bearer token injected server-side via `__API_TOKEN__`.
- **Lovelace card untouched:** `card/` files, resources, www copy, and `node --test` suite remain 100% functional and unmodified.
- **Version bumps forbidden:** Never touch version numbers or tags.

## Review Focus

1. **Path traversal on static asset serving:** An attacker requesting `GET /assets/../../etc/passwd` or similar must be blocked by the resolve-and-prefix traversal guard (`_resolve_safe`).
2. **409 conflict & retry logic:** Concurrent config edits must trigger refetch and retry once, then revert/error gracefully.
3. **Dark mode & responsive layout:** Must render correctly in dark mode (`prefers-color-scheme`) and collapse to single-column under 600px.
4. **Fresh clone test resilience:** `pytest` must pass even when `ui/dist` is not built yet (falling back to legacy `INDEX_HTML`).
5. **Token injection accuracy:** `__API_TOKEN__` placeholder must be replaced with the exact session token without leaving template artifacts.

---

### Task 1: Daemon Static File Serving & `--ui-dir` Support

**Files:**
- Modify: `homealarm/api.py`
- Modify: `homealarm/__main__.py`
- Test: `tests/test_api.py`

**Interfaces:**
- Consumes: `ApiServer`, `_ApiHandler`, `serve()`
- Produces: `ApiServer.ui_dir`, `_ApiHandler._resolve_safe()`, GET `/` serving `ui/dist/index.html` with token injection, GET `/assets/...` (or non-api routes) with traversal guard, GET `/classic`.

- [ ] **Step 1: Write failing tests in `tests/test_api.py` for UI serving, traversal guard, fallback, and `/classic`**

```python
def test_ui_serving_with_index_html(tmp_path):
    # test that when ui_dir/index.html exists, GET / serves it with token substituted
    ...
```

- [ ] **Step 2: Run pytest to verify tests fail**

Run: `pytest tests/test_api.py -k test_ui -v`
Expected: FAIL (arguments or route not defined)

- [ ] **Step 3: Implement `--ui-dir` in `__main__.py` and safe asset resolution in `homealarm/api.py`**

Add `--ui-dir` argparse argument, pass `ui_dir` to `serve()`, implement `_resolve_safe()` in `_ApiHandler` with prefix checking (`str(resolved).startswith(str(self.ui_dir.resolve()))`), and route `GET /` and assets.

- [ ] **Step 4: Run pytest to verify tests pass**

Run: `pytest tests/test_api.py -k test_ui -v`
Expected: PASS

- [ ] **Step 5: Commit changes**

```bash
git add homealarm/api.py homealarm/__main__.py tests/test_api.py
git commit -m "feat: add --ui-dir support and secure static file serving with fallback"
```

---

### Task 2: Scaffold React + Vite App (`ui/`) and shadcn/ui Base

**Files:**
- Create: `ui/package.json`
- Create: `ui/tsconfig.json`
- Create: `ui/vite.config.ts`
- Create: `ui/index.html`
- Create: `ui/src/index.css`
- Create: `ui/src/lib/utils.ts`
- Test: `ui/src/utils.test.ts`

**Interfaces:**
- Consumes: Daemon API (`/state`, `/timeline`, `/config`, `/sensors`, `/rules`)
- Produces: `ui/dist/` build output, `cn()` utility, base CSS variables.

- [ ] **Step 1: Write `ui/package.json`, `ui/tsconfig.json`, `ui/vite.config.ts`, `ui/index.html`**

Set up Vite config with `base: "./"`, Tailwind v4 plugin, React plugin, and Vitest.

- [ ] **Step 2: Create Tailwind v4 entry `ui/src/index.css` and `ui/src/lib/utils.ts`**

Include shadcn theme variables and alarm level colors (`--level-normal`, `--level-urgent`, `--level-attention`).

- [ ] **Step 3: Write helper unit tests in `ui/src/utils.test.ts` (ported from card helpers)**

Port test assertions for `formatDuration`, `formatSince`, `peopleHome`, `filterEvents`, `whenString`.

- [ ] **Step 4: Install dependencies and run vitest**

Run: `cd ui && npm ci && npm test`
Expected: PASS

- [ ] **Step 5: Commit UI scaffold**

```bash
git add ui/
git commit -m "feat: scaffold ui React app with Vite, Tailwind v4 and vitest"
```

---

### Task 3: Typed API Client & Polling Hook

**Files:**
- Create: `ui/src/types.ts`
- Create: `ui/src/api.ts`
- Create: `ui/src/hooks/usePoll.ts`
- Test: `ui/src/api.test.ts`, `ui/src/hooks/usePoll.test.ts`

**Interfaces:**
- Consumes: Daemon API endpoints
- Produces: `fetchState()`, `fetchTimeline()`, `fetchConfig()`, `postRules()`, `postConfig()`, `usePoll()` hook with 409 retry handling.

- [ ] **Step 1: Write failing tests for typed API calls and 409 retry logic in `ui/src/api.test.ts`**

- [ ] **Step 2: Implement `ui/src/types.ts`, `ui/src/api.ts`, and `ui/src/hooks/usePoll.ts`**

- [ ] **Step 3: Run vitest to verify API & hook tests pass**

Run: `cd ui && npm test`
Expected: PASS

- [ ] **Step 4: Commit API client and hooks**

```bash
git add ui/src/types.ts ui/src/api.ts ui/src/hooks/
git commit -m "feat: add typed API client with 409 retry and usePoll hook"
```

---

### Task 4: UI Components (Dashboard Tab) with shadcn/ui

**Files:**
- Create: `ui/src/components/ui/*` (shadcn primitives: Button, Tabs, Card, Badge, Input, Select, Switch, Checkbox, Dialog, Alert, Tooltip, Separator, ScrollArea, Skeleton)
- Create: `ui/src/components/Banner.tsx`
- Create: `ui/src/components/RoomGrid.tsx`
- Create: `ui/src/components/RoomTile.tsx`
- Create: `ui/src/components/RoomPanel.tsx`
- Create: `ui/src/components/Timeline.tsx`
- Create: `ui/src/components/Filters.tsx`
- Create: `ui/src/App.tsx`
- Create: `ui/src/main.tsx`

**Interfaces:**
- Consumes: `usePoll`, API client, types
- Produces: Full dashboard view in React, mounting legacy config editor in Settings tab.

- [ ] **Step 1: Generate / author shadcn/ui primitives and app components**

Build App shell with shadcn `Tabs` ("Dashboard" and "Settings"). Dashboard tab includes multi-person banner, room grid with status dots/zones/severity borders, expandable room panel (rule editing/adding via POST `/rules` or `/config`), timeline feed with room/severity/alarms-only filters. Settings tab mounts `<homealarm-config>` custom element.

- [ ] **Step 2: Run typecheck and tests**

Run: `cd ui && npm run typecheck && npm test`
Expected: PASS

- [ ] **Step 3: Build UI production bundle**

Run: `cd ui && npm run build`
Expected: `ui/dist/index.html` produced successfully.

- [ ] **Step 4: Run full daemon pytest suite with UI dist present**

Run: `python -m pytest tests/ -v`
Expected: PASS

- [ ] **Step 5: Commit dashboard components and app**

```bash
git add ui/src/ ui/index.html ui/package.json ui/tsconfig.json ui/vite.config.ts
git commit -m "feat: implement React dashboard app with shadcn/ui components"
```

---

### Task 5: Multi-Stage Dockerfile, CI Workflows & Docs

**Files:**
- Modify: `Dockerfile`
- Modify: `.dockerignore`
- Modify: `.github/workflows/ci.yml`
- Modify: `run.sh`
- Modify: `docs/dev-loop.md`
- Modify: `AGENTS.md` (if needed)

**Interfaces:**
- Consumes: `ui/dist/` build output
- Produces: Production Docker image containing pre-built React app, updated CI workflow (`ui` job).

- [ ] **Step 1: Update `Dockerfile` to multi-stage (Node build -> Python runtime)**

```dockerfile
FROM node:24-alpine AS ui-build
WORKDIR /app/ui
COPY ui/package.json ui/package-lock.json ./
RUN npm ci
COPY ui/ ./
RUN npm run build

FROM python:3.12-slim
...
COPY --from=ui-build /app/ui/dist /app/ui/dist
```

- [ ] **Step 2: Update `.dockerignore`, `run.sh`, and `.github/workflows/ci.yml`**

Add `ui/node_modules` to `.dockerignore`, pass `--ui-dir /app/ui/dist` in `run.sh`, and add a dedicated `ui` CI job (typecheck, vitest, build).

- [ ] **Step 3: Run docker build smoke test locally**

Run: `docker build -t homealarm:ci .`
Expected: BUILD SUCCESS

- [ ] **Step 4: Run all test suites and linters**

Run: `python -m pytest tests/ -v && node --test tests/card.test.js tests/card-config.test.js && cd ui && npm test`
Expected: All tests pass.

- [ ] **Step 5: Commit final integration changes**

```bash
git add Dockerfile .dockerignore run.sh .github/workflows/ci.yml docs/dev-loop.md
git commit -m "feat: add multi-stage Dockerfile build for React UI and update CI"
```
