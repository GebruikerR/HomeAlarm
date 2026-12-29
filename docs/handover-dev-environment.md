# Handover — dev environment exploration

Purpose: establish the development environment for the Home Alarm project so an
implementer can build and test against the live HAOS laptop. Read the spec
(`docs/superpowers/specs/2026-12-29-homealarm-design.md`) and the plan
(`docs/superpowers/plans/2026-12-29-homealarm.md`) first.

## Environment facts (captured 2026-12-29)

- This machine is a Hyper-V Windows VM with network access.
- Python 3.14.11, Node v24.24.0, git 2.56.1 are present.
- `pytest` is NOT installed yet.
- Working dir: `C:\Users\local\Documents\homealarm` (not yet a git repo).
- The HAOS laptop runs Home Assistant OS on the same LAN and is reachable from
  this VM. FP2 sensors connect via a Zigbee USB stick on the laptop; the FP300
  connects over WiFi.

## What to set up (Task 0 of the plan)

1. Install pytest: `pip install pytest`; confirm `python -m pytest` runs.
2. Discover the HAOS laptop's LAN IP (ping / router / `arp`). Create a
   long-lived access token in HA (Settings > People > your user > Security >
   Long-lived access tokens).
3. Store in a gitignored `.env`: `HA_BASE_URL=http://<ip>:8123`, `HA_TOKEN=***
4. `git init` in the project dir; first commit of the docs.
5. Dev loop: run the daemon locally against live HA using the token; load the
   card by adding `card/homealarm-card.js` (and `card/config-editor.js`) as
   Lovelace resources (Settings > Dashboards > Resources).
6. Note: configuration is edited through the visual WYSIWYG editor (plan Task
   11); the YAML/JSON is background storage only, for copying and testing.

## How to run / test

- Daemon tests: `python -m pytest tests/ -v` (from project root).
- Card helper tests: `node --test tests/card.test.js`.
- Daemon against live HA: `python -m homealarm --config config.example.yaml`
  (reads `.env` for base URL + token).

## Open discovery items

- HAOS LAN IP and token (must be obtained on the network).
- Exact HA entity ids of the FP2/FP300 sensors (from HA's device list).
- Whether the card can be loaded during dev without rebuilding (yes: resource
  file served from the repo or copied into HA's www folder).

## Pointers

- Spec: `docs/superpowers/specs/2026-12-29-homealarm-design.md`
- Plan: `docs/superpowers/plans/2026-12-29-homealarm.md`
- Dashboard options + spec/feasibility: `docs/superpowers/specs/2026-12-29-dashboard-*.md`