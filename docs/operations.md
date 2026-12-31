# Operations

Day-two operations for the home alarm daemon: adding sensors, editing
rules, adding notifiers, and restoring from backup. All config edits go
through the visual editor or the write API; the daemon is the single owner
of the config file and adopts changes on its next poll without a restart.

## Adding a sensor

1. Make sure the binary sensor exists in HA and its entity id is known.
   Rooms are the HA areas minus `ignore_rooms`, and a sensor's room is the
   HA area the sensor is assigned to: assign the sensor to its area in HA
   (Settings > Devices & Services > Areas) and it appears in that room.
2. In the visual editor (`homealarm-config` card), the room tiles are
   filled from discovery; add the sensor to the config by picking it from
   the "add sensor..." dropdown (filled from `GET /sensors`) and pressing
   "Add sensor", or edit the config YAML directly:

   ```yaml
   sensors:
     - entity: binary_sensor.fp2_kitchen
   ```

   The config declares sensors only — no `rooms:` block and no per-sensor
   `room:` key. For FP300 sensors add `zones: [sofa, table]` and
   `count_people: true` to use the target people count for multi-person
   detection. To hide an area entirely, list its id under `ignore_rooms`.
3. The editor writes the whole config back through `POST /config`; the
   daemon picks it up on the next poll. If another writer changed the config
   first, the write is rejected with 409 and the editor refetches and retries
   once.

## Editing rules

Rules are edited in the card's rules panel (one rule at a time, addressed by
room and its index among that room's rules) or in the YAML:

```yaml
rules:
  - room: bedroom
    when: after 09:30        # in_room_after: still in room after this time
    level: urgent
  - room: bathroom
    when: longer than 60m    # dwell_gt
    level: urgent
    enabled: true            # optional, default true
  - room: living
    when: still for longer than 120m   # present_still_gt
    level: urgent
    persistent: true         # keeps firing while multi-person is active
```

- `level` must be one of the configured `levels`.
- A rule fires once, clears silently when the condition stops holding, and
  fires again on re-trip; there is no acknowledgement.
- While multi-person is active, non-persistent rules are paused (recorded but
  not notified); persistent rules keep firing.
- Single-rule edits go through `POST /rules` with
  `{ room, rule: <index>, fields: {...}, config_version }`; the card refetches
  and retries once on a 409 stale version, then reverts.

## Adding a notifier

1. Add the recipient under `notify.recipients`:

   ```yaml
   notify:
     recipients:
       - { name: Alice, via: telegram }
       - { name: Bob,   via: telegram_bot }
   ```

   `via` must be one of the registered platforms: `telegram`,
   `telegram_bot`, `notify`, `email`, `pushover`.
2. The platform senders are thin stubs wired at deploy time; configure the
   actual transport for each platform where the daemon is deployed. A failing
   sender is logged and does not stop the loop or the other recipients.
3. Every fired alarm sends one message per recipient, e.g.
   `homealarm: bathroom present longer than 60 minutes (urgent)`.

## Multi-person behaviour

`multi_person.confirm` (default `5m`) is how long two people must be
confirmed before multi-person mode engages; `back_to_single` (default
`10m`) is how long the house must be single-occupancy before timers reset to
zero and paused trips do not reopen. Optional `alarm_after` and
`alarm_between` make multi-person itself alarm by duration and by night
window. Momentary sensor overlap does not flip the mode because of the
debounce.

## Restoring from backup

State lives in two files in the add-on's config directory:

- `homealarm.yaml` — the whole config (sensors, rules, levels,
  multi_person, notifiers, recipients, ignore_rooms). Rooms are discovered
  from HA and never stored here.
- `homealarm.db` — SQLite: the `events` timeline, the `alarms` log, and the
  `meta` table holding `config_version`.

To restore, copy both files back into the add-on's config directory and
restart the add-on. The config version travels with the database, so card
edits made against the old database will be rejected with 409 and the card
refetches the restored config. To back up, copy the two files somewhere safe
(the daemon keeps writing to them, so a plain file copy between polls is
fine for this workload).

## Config compatibility (update safety)

There is at least one working install in the field. An app update must
never change, reject, or corrupt the config an install already carries.
The rules below are enforced by tests; changing the config format means
updating those tests deliberately, not by accident.

1. **Startup never writes an existing config.** The daemon writes
   `homealarm.yaml` in exactly two situations: first boot, when the file
   does not exist yet (it seeds a default), and when the user edits via
   the API or the visual editor. Startup sensor adoption only happens in
   memory for an existing install, so an update can never rewrite,
   reformat, or strip comments from the file
   (`test_adopt_at_startup_never_rewrites_an_existing_config`).
2. **Schema changes are additive only.** New fields must be optional with
   a sensible default so old configs keep loading. Never make an existing
   field required. Renames or removals must keep a load-time alias so an
   old config still loads after the update.
3. **Never tighten validation so an old config fails to load.** A config
   that loaded in the previous version must load in the next one; if a
   value becomes obsolete, migrate it or warn — never crash the daemon at
   startup. Unknown top-level keys are ignored on load (pinned by
   `test_unknown_top_level_keys_are_ignored`); note they are dropped on
   write-back, because the daemon owns the whole file.
4. **The installed format is pinned.** `tests/test_config_compat.py`
   carries a golden copy of a field install's config (comments, the
   optional `attention` level, hand-written rules) and asserts it loads
   and round-trips stably. Treat a change to those tests as a config
   format change: update the fixture on purpose and bump the add-on
   version.
5. **Add-on options follow the same rule.** In the add-on manifest
   (`config.yaml`) keep schema fields optional (`str?`) and listed under
   `options:`, so an update never invalidates the options an install
   already has.

## Daemon knobs

- `HOMEALARM_API_TOKEN` — bearer token for write endpoints (default
  `homealarm`; change it).
- `HOMEALARM_POLL_INTERVAL` — poll interval seconds (default 15).
- `HOMEALARM_CONFIG` / `--config` — config path (default
  `/config/homealarm.yaml`).
- `--host`, `--port` (default 8300), `--db` — server bind and database path.
- `HA_BASE_URL`, `HA_TOKEN` — HA connection (default base URL
  `http://homeassistant:8123`).

Write-back entities: `sensor.homealarm` (state `ok` with `current_room`,
`occupied_rooms`, `multi_person`, `alarms` attributes) and
`binary_sensor.homealarm_multi_person` (`on`/`off`).