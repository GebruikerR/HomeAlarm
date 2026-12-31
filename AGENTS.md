# AGENTS.md — working on the Home Alarm repo

Config-driven presence tracking for an elderly person: a Python daemon
(`homealarm/`) that reads binary-sensor presence from Home Assistant, keeps
a room state machine, evaluates rules, notifies caregivers and serves a JSON
API; a vanilla-JS Lovelace card (`card/`, no build step); an HA add-on at
the repo root (manifest `config.yaml`, entrypoint `run.sh`, `Dockerfile`,
`repository.json`).

## Work via issues and pull requests

Work is tracked in GitHub issues; every change lands through a pull
request. There are no direct commits to `main` and no exceptions — doc-only
and config-only changes included.

- **Open an issue for the work.** Bugs, features and chores start as an
  issue (`gh issue create`); keep it updated as scope becomes clear.
- **A PR does not need an issue**, but when a change resolves an issue its
  PR body must close it with a closing keyword — `Closes #123` (or
  `Fixes #123`) — so GitHub closes it automatically on merge. Never close
  by hand what a PR resolves.
- **Branch first.** Create a feature branch off `main` before touching any
  file (`feat/<topic>`, `fix/<topic>`, `docs/<topic>`, `chore/<topic>`,
  kebab-case). Never work on `main` itself.
- **Commit on the branch.** Focused commits, imperative summary (see
  Conventions below).
- **Test before opening.** Run the relevant suites locally (see Tests)
  plus any linters CI enforces; the PR must be green-ready.
- **Push the branch and open a PR** with `gh pr create` (gh is installed
  and authenticated on this machine). Title: imperative summary. Body:
  what changed, why, how it was tested (paste test output), and the
  `Closes #N` line when applicable.
- **CI must pass.** Never leave a red PR; fix forward on the same branch
  and push again.
- **Merging is the user's decision.** Agents never merge their own PRs and
  never push to `main` — wait for the user to merge, or for an explicit
  instruction to merge.

## Develop locally — never use the release workflow to iterate

The release flow (commit → push → GitHub release → update add-on) is for
**shipping only**. For any code change, iterate locally:

1. Create a local dev config (gitignored): copy `config.example.yaml` to
   `config.dev.yaml` and replace the placeholder sensor ids with real ones
   from your HA. A running daemon lists entity ids at `GET /sensors`; a
   sensor's room is the HA area it is assigned to (rooms are discovered,
   never declared in the config).
2. Put `HA_BASE_URL` and `HA_TOKEN` in `.env` (gitignored). It is loaded
   from the working directory — **always start the daemon from the repo
   root**.
3. Start the daemon:

   ```
   python -m homealarm --config config.dev.yaml
   ```

4. Open **http://localhost:8300/** — a standalone dashboard with live data;
   the API token is injected server-side, no auth setup needed.
5. Edit `card/*.js` or `homealarm/*.py`, refresh the page. The daemon
   serves card files straight from the working tree (`/card/<file>`), so
   changes go live on refresh — no build, no release. Use Ctrl+F5 after
   card edits (no `Cache-Control` is sent; browsers cache ES modules).

For iterating inside the real HA dashboard (dev Lovelace resources pointed
at the local daemon) and live reload with `livereload`, see
`docs/dev-loop.md`.

## Tests

- Daemon: `python -m pytest tests/ -v` (from the project root).
- Resilience (HA dies/breaks mid-loop): `python -m pytest tests/test_resilience.py -v`.
- Card helpers: `node --test tests/card.test.js tests/card-config.test.js`.
- CI also runs hadolint, shellcheck, yamllint (`.yamllint`) and a docker
  build smoke test — keep YAML and shell files conforming.

## Gotchas

- **Write-back collision**: every poll the daemon writes its snapshot to two
  shared HA entities (`sensor.homealarm`,
  `binary_sensor.homealarm_multi_person`). A local dev daemon and the
  production add-on daemon running at the same time overwrite each other's
  values there. There is no flag to disable write-back — run one or the
  other, not both.
- The production add-on is **ingress-only**: its API is not reachable from
  the dev machine. The dev daemon talks to HA directly using `.env`.
- The API implements GET/POST only — `curl -I` (HEAD) returns 501; use GET.
- `config.dev.yaml`, `homealarm.yaml` and `homealarm.db` (created next to
  the config) are local artifacts; never commit them or real entity ids
  from them.
- The add-on's `run.sh` copies `card/*.js` into HA's `www` at container
  start — the add-on never reads the repo's card files at runtime.

## Version bumps — never do them yourself

The `version:` field in `config.yaml` (the add-on manifest), git tags, and
GitHub releases are **the user's decision, never an agent's**. Do not bump
a version, create a tag, or cut a release on your own initiative — not as a
"finishing touch", not to complete a task, not even when asked to
"push and release" without a version being named. This repo has no release
automation (CI only); releases are made manually on GitHub, which makes the
user's intent the only safe trigger.

Instead:

1. State clearly in chat what the pending changes warrant (e.g. "this is a
   patch-worthy fix — propose 0.1.12") and why.
2. Wait for the user's explicit confirmation of a version number.
3. Only then edit `config.yaml`, tag, or create the release.

If the user asks for a release or push without naming a version, ask which
version they want before touching anything.

## Conventions

- Commit messages: imperative summary; prefix `[skip ci]` for
  doc/config-only changes. Push the feature branch and open a PR per the
  workflow above; **never push to `main`, never merge your own PR**.
- Keep `config.example.yaml` generic: no real entity ids, device models,
  area names or personal names — it is the public template (and pinned by
  `tests/test_config.py`).
- The config format is install-critical: at least one field install carries
  a hand-edited config. Schema changes must be additive, startup must never
  rewrite an existing config file, and old configs must keep loading (see
  `docs/operations.md` §Config compatibility and
  `tests/test_config_compat.py`).
- Rooms come from HA's area registry; never add a `rooms:` block to a
  config.