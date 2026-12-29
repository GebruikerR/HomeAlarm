# Home Alarm — rooms from Home Assistant (single source of truth)

Date: 2026-12-29
Status: proposed (awaiting approval)
Supersedes the `rooms:`/`room:` parts of `2026-12-29-homealarm-design.md`.

## Intent and why

Today the room a sensor belongs to is declared twice: once in Home Assistant (each
sensor is assigned to an area) and again in the daemon config (`sensors[].room`,
plus the top-level `rooms:` block that gives ids and display names). That is two
sources of truth that can drift. Home Assistant becomes the single source of
truth: rooms are its areas, and a sensor's room is the area it is assigned to in
HA. The config keeps only what HA does not know.

## Goals

- Rooms = HA areas, discovered at runtime, minus an ignore list.
- A sensor's room = the area it is assigned to in HA (entity registry).
- The config drops the `rooms:` block and the per-sensor `room:` field.
- A top-level `ignore_rooms:` list filters which areas become alarm rooms.
- The visual editor stops managing room membership (read-only, discovered) and
  instead manages the ignore list; everything else it edits is unchanged.

## Non-goals

- Renaming, reordering, or creating areas from the editor (that stays in HA).
- Overriding a sensor's room away from its HA area (single source of truth means
  the area wins).
- Automatic migration of an existing config (the add-on is not deployed yet); the
  loader simply ignores a legacy `rooms:` block / `room:` field and warns once.

## Constraints

- The daemon is stdlib-only (no new dependencies).
- HA exposes areas only over its websocket API: `/api/areas` is 404 and entity
  states carry no `area_id`, so the daemon needs a minimal websocket client
  (stdlib `socket` + RFC6455 handshake) to call `areas/area_registry/list` and
  `config/entity_registry/list`.
- HA is on the LAN (port 80) with a Bearer token; sensors are not online yet, so
  discovery must tolerate missing/empty areas.

## Approaches considered

- **A — rooms and sensor→room both from HA (chosen).** One source of truth; the
  config keeps only entity ids, zones, count_people, rules, levels, notifiers,
  recipients, multi-person, and the ignore list.
- **B — rooms from HA, sensor→room stays in config as an area id.** Smaller
  change, but keeps the second declaration the user objected to. Rejected.
- **C — keep config rooms and sync them from HA.** Still two sources. Rejected.

## The how (controller calls)

- **Discovery.** On startup, on every config reload, and every ~5 minutes the
  daemon opens HA's websocket, authenticates with the Bearer token, and reads
  `areas/area_registry/list` (area_id, name) and `config/entity_registry/list`
  (entity_id → area_id). It builds `rooms` = areas minus `ignore_rooms`, and
  sensor→room = the sensor's area_id resolved to its area.
- **Resilience.** The last successful discovery is cached; if a refresh fails the
  daemon keeps the last known rooms so the dashboard does not blank out.
- **Config schema.** `sensors:` keeps `entity`, `zones`, `count_people`,
  `multi_person` and drops `room`. Top-level `ignore_rooms: [area_id, ...]`.
  The `rooms:` block is removed; a legacy one is ignored with a one-time warning.
- **Unassigned sensors.** A configured sensor with no area in HA is still polled
  but has no room (logged once); it does not contribute to any room tile.
- **Room identity/order.** Room id = area_id, display name = area name; the grid
  orders rooms by name for stability.
- **Editor.** The rooms list is read-only (from the discovered rooms); the editor
  shows a checkbox per area to toggle `ignore_rooms`. Sensor rows show their
  discovered room read-only and still edit zones / count_people / multi_person.
  Rules, levels, notifiers, recipients, and multi-person are edited as before.
- **API.** `GET /config` returns the discovered rooms plus `ignore_rooms`;
  `POST /config` persists sensor settings and `ignore_rooms` (never rooms).
  `GET /state`, `/timeline`, `/sensors`, `POST /rules` keep their shapes.
- **Card / write-back.** Unchanged shapes; rooms now come from discovery.

## What's left to the builder

The exact websocket client and registry message shapes, the refresh/caching
timing, error handling when HA is unreachable, and the test coverage for
discovery, the ignore list, unassigned sensors, and the editor's read-only rooms.