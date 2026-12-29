# Home Alarm

Config-driven presence tracking for an elderly person, running as a Home
Assistant add-on daemon on a HAOS laptop, with a custom Lovelace card for
caregivers. See `docs/superpowers/specs/2026-12-29-homealarm-design.md` (spec)
and `docs/superpowers/plans/2026-12-29-homealarm.md` (plan).

## Dev environment

- Python 3.14 with `pytest` installed; Node 24 for card helper tests.
- `.env` (gitignored) holds the live HA connection:
  - `HA_BASE_URL=http://<laptop-lan-ip>:8123`
  - `HA_TOKEN=***` (long-lived access token: HA > Settings > People >
    your user > Security > Long-lived access tokens)

## Dev loop

1. Run the daemon locally against the live HA instance:

   ```
   python -m homealarm --config config.example.yaml
   ```

   It reads `.env` for the base URL and token.

2. Load the card without rebuilding: add `card/homealarm-card.js` (and
   `card/config-editor.js`) as Lovelace resources — HA > Settings > Dashboards >
   Dashboards > (your dashboard) > Edit > Resources > Add resource. Alternatively
   copy the files into HA's `www` folder and reference them there.

## Tests

- Daemon: `python -m pytest tests/ -v` (from the project root).
- Card helpers: `node --test tests/card.test.js`.

## Configuration

Configuration (rooms, sensors, zones, rules, levels, notifiers) is edited
through the visual WYSIWYG editor (plan Task 11); the YAML/JSON is background
storage only, used for copying and testing. The daemon is the single owner of
config and the visual editor is the validated writer.