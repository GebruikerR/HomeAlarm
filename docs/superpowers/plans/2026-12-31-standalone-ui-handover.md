# Handover — execute the standalone UI plan (fresh context)

You are implementing `docs/superpowers/plans/2026-12-31-standalone-ui.md`
from a fresh session. The design is approved; the plan is written and
self-reviewed; nothing has been implemented yet. Your job: execute the plan
task by task, natively (you implement every task yourself), then one
whole-branch review, then the PR. Do not redesign — the spec and plan are
the authority; settle ambiguities with rulings and keep going.

## Read first, in this order

1. `AGENTS.md` (repo root) — workflow rules: issue + PR per change, never
   commit to main, never merge your own PR, never bump versions or cut
   releases, test before opening the PR.
2. `docs/superpowers/specs/2026-12-31-standalone-ui-design.md` — the
   approved design (binding authority).
3. `docs/superpowers/plans/2026-12-31-standalone-ui.md` — the plan you are
   executing (6 tasks, TDD steps with exact commands and expected output).
4. The skills below, loaded as you go:
   - `superpowers:executing-plans` — your execution process (setup, ledger,
     task loop, completion contract, final review). Load it now.
   - `superpowers:test-driven-development` — before Task 1; governs every
     step of every task.
   - `superpowers:systematic-debugging` — whenever a step's output does not
     match its `Expected:` line.
   - `superpowers:verification-before-completion` — before claiming any
     task or the whole branch done.
   - `superpowers:requesting-code-review` + its `code-reviewer.md` — for the
     final whole-branch review (dispatch a fresh reviewer subagent; you are
     the implementer, not the reviewer).
   - `superpowers:finishing-a-development-branch` — after the review is
     clean.

## Where the work happens

- **Worktree:** `C:/Users/local/Documents/homealarm/.worktrees/standalone-ui`
  on branch `feat/standalone-ui`, already rebased onto current `main`
  (merge-base `8af237a`). Do all work there. The main checkout
  (`C:/Users/local/Documents/homealarm`) is shared with another session of
  the user's — never switch its branch, never commit there.
- **Branch state:** two commits exist already (design doc + this plan and
  its handover). Start from `HEAD`; do not redo them.
- **Ledger:** the executing-plans skill creates the workspace at
  `.superpowers/sdd/2026-12-31-standalone-ui/` (git-ignored) with a
  `progress.md` ledger. First line: `# SDD ledger — plan:
  docs/superpowers/plans/2026-12-31-standalone-ui.md`. One line per task,
  written in the same message as each commit. If the ledger already names
  this plan and has `Task <N>: complete` lines, those tasks are done —
  resume at the first task without one; trust the ledger and `git log` over
  your own recollection.

## Environment facts (verified 2026-12-31)

- Windows VM; run commands from the worktree root. Python 3.12+ with pytest
  installed; Node v24 available (`node --test` works for the card tests).
- `gh` is installed and authenticated (issues + PRs).
- The repo's test suites today: `python -m pytest tests/ -v` and
  `node --test tests/card.test.js tests/card-config.test.js`. Both must stay
  green after every task. CI also runs hadolint, shellcheck, yamllint and a
  docker build smoke test — keep `Dockerfile`, `run.sh`, YAML conforming.
- The daemon is stdlib-only (PyYAML the sole dependency). Do not add Python
  deps. The UI adds Node deps under `ui/` only.
- Local dev artifacts that must never be committed: `config.dev.yaml`,
  `homealarm.yaml`, `homealarm.db`, `.env`, `ui/node_modules/`, `ui/dist/`.
- The add-on files live at the repo root: `Dockerfile`, `run.sh`,
  `config.yaml` (manifest — version field is the user's, never touch),
  `repository.json`.

## Key facts about the current code (grounding you will need)

- `homealarm/api.py`: `INDEX_HTML` (the standalone page with `__API_TOKEN__`
  placeholder and tab logic), `ApiServer` (`state()`, `timeline(day)`,
  `config_payload()`, `sensors()`, `post_rules`, `post_config` with 409 on
  stale `config_version`), `_ApiHandler.do_GET` routing (`/state`,
  `/timeline`, `/config`, `/sensors`, `/card/*`, `/`), `_serve_card`
  (basename traversal guard — mirror this pattern for `/assets/`),
  `serve(...)` factory.
- `homealarm/__main__.py`: `_parse_args` (add `--ui-dir` here), `main()`
  wires `card_dir` and calls `serve(...)` — the UI dir default goes next to
  that line.
- `card/homealarm-card.js`: the behaviour spec for the React dashboard —
  `_poll` (Promise.all of /state, /timeline?day=today, /config every 10 s),
  `_write` (409 refetch-and-retry-once-then-revert), `_render*` methods
  (banner, now-line, grid, tiles, room panels, rule rows, timeline, alarm
  history), `parseWhen`/`whenString`, LEVEL_COLORS.
- `card/helpers.js`: pure helpers to port (`filterEvents`, `peopleHome`,
  `formatDuration`, `formatSince`). `card/config-helpers.js`: `configToForm`,
  `formToConfig`, `validateForm`, `PLATFORMS`.
- `tests/test_api.py`: the `env` fixture pattern (serve on port 0, `_request`
  helper) — new UI-serving tests follow it. `tests/harness.py`: fake-HA
  harness for daemon-level tests.
- The card is kept working during transition: `/card/*` serving, the www
  copy in `run.sh`, and the Lovelace resources all stay untouched.

## Decisions already made (do not re-litigate)

- Stack: React 19 + TypeScript + Vite; vitest for UI tests. No component
  library in phase 1 (port the card's CSS). No HMR dev server — `vite build
  --watch` + refresh.
- Scope: exact parity with the card's Dashboard tab; day picker and offline
  banner deferred (not built). Settings tab mounts the existing vanilla
  `<homealarm-config>` element during transition; React editor is phase 2,
  out of scope here.
- Serving: `/` = built UI when `ui/dist/index.html` exists, else today's
  `INDEX_HTML`; `/classic` = old page; token injected server-side into the
  served HTML only (never in repo or build output); assets page-relative
  (`base: "./"`) for HA ingress.
- Phasing: this plan is phase 1 only. Do not remove the card, do not write
  the React config editor, do not bump the add-on version.

## Execution order and gates

Tasks 1→6 exactly as the plan lists them. Per task: read its brief via the
executing-plans `task-start` script, work the steps in order (RED first —
watch every test fail before implementing), compare every `Expected:` line
against real output, commit as the plan says, then `task-done` with the
task's test command. Rulings for plan/spec conflicts go in the ledger as
`Ruling: ...` and you keep going; only four things stop you (irreversible
operation, security-sensitive action, side effect outside the worktree that
norms say to ask about — e.g. a merge or push to a shared branch — or a
plan so broken every path is a guess).

After Task 6's commit: run the final whole-branch review (fresh reviewer
subagent on the most capable model, using `code-reviewer.md`, with the
review package from `review-package`, the plan's Review Focus verbatim, and
the ledger's Ruling lines). Fix Critical/Important findings in one pass,
each RED→GREEN; ledger minors as deferred. Then finishing-a-development-
branch: push `feat/standalone-ui`, open the issue + PR per AGENTS.md with
`Closes #N`, paste test output in the body. Never merge. State the branch
name and every ruling in your final message to the user.

## Definition of done

- All 6 tasks complete with green ledger lines.
- `python -m pytest tests/ -v`, `node --test tests/card.test.js
  tests/card-config.test.js`, and `cd ui && npm run typecheck && npm test &&
  npm run build` all pass from the worktree.
- `docker build` succeeds; running image serves `/state` (200) and `/`
  (React shell with token injected).
- Final review clean or its findings fixed and ledgered.
- PR open with issue reference and test output; nothing merged; no version
  bumped.