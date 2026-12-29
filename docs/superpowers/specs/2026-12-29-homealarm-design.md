# Home Alarm — elderly presence tracking (design)

Date: 2026-12-29
Approach chosen: **C — external daemon + custom Lovelace card** (user picked).
Deployment: **Home Assistant OS installed on the laptop**; a **Zigbee USB stick**
connects the FP2 sensors, and the **FP300 connects over WiFi**. The daemon is
packaged as a **custom HA add-on** (a separate process managed by HAOS).

## Intent & why

Track a single elderly person through their home using Aqara mmWave presence
sensors (FP2 over the Zigbee stick, FP300 over WiFi), recorded as a room-by-room
timeline. Rules hang off rooms (e.g. "still in bed past 9:30", "bathroom > 1h",
"living room present but not moving > 2h"); when one trips, a configurable list
of people gets a phone notification. The system must be modular: rooms, sensors,
zones, rules, severity levels and notifiers are all configuration, not code. Configuration is edited through a visual (WYSIWYG) UI; the underlying YAML/JSON lives in the background only, for copying and testing.

## Goals

- Record a chronological timeline of room/zone changes with timestamps.
- Per-room stay-duration rules with thresholds and severity levels; fire once,
  auto-clear silently when the condition resolves; a re-trip fires again; notify
  every listed person.
- Detect multiple persons present and pause alarms while it holds, with
  debounce timeouts and the ability to make multi-person itself an alarm.
- A custom Lovelace dashboard card: room grid, expandable room panel (rules +
  room timeline), activity timeline with alarms and configurable filters,
  multi-person banner; responsive for mobile and desktop.
- Pluggable messaging: any notifier platform can be added later without touching
  rule logic; recipient list configurable. No recurring cost (or stupidly low).
- Visual (WYSIWYG) configuration: a non-technical person adds rooms, attaches
  sensors, defines rules, and sets multi-person and recipients through the UI,
  without remembering any syntax.
- Selected people can view the dashboard on their phone (remote access).
- Runs entirely on the one HAOS laptop.

## Non-goals / anti-goals

- Not camera-based; radar points only, no image or audio (privacy).
- Not multi-person *identification/tracking*: multi-person *detection* (≥2
  present) is supported and pauses alarms; who the second person is may be
  unknown.
- Not cloud-dependent; remote access is via Tailscale (free) or a cheap domain
  (low recurring cost), not a requirement.
- Not hardcoded rooms/sensors: the model is data-driven, with each sensor
  explicitly assigned to a room in config.

## Constraints

- Single HAOS laptop; HA reads FP2 sensors via the Zigbee stick and the FP300
  over WiFi.
- No recurring cost, or stupidly low: phone dashboard access for selected people
  must cost nothing (Tailscale) or a cheap domain (~low per year).
- Adding a room / sensor / rule / level / notifier must be a config edit, not
  new logic, and is done in the visual UI. The daemon is the single owner of
  config; the visual editor is the validated writer.

## Architecture

```
FP2 sensors --zigbee--> Home Assistant (HAOS)   FP300 --wifi--> HA
                             ^  |
                    reads    |  |  writes results back (entities + JSON)
                             |  v
                           daemon (custom HA add-on, separate process)
                             |
                             +--> phone notifications (when a rule trips)
                             +--> custom Lovelace card (room grid + timeline)
```

The daemon reads presence state from HA for every configured sensor, maintains
"current room + since", computes dwell, records timeline events, evaluates
rules, computes multi-person (with debounce), and on trip sends notification to
all listed people and writes results back into HA (entities + JSON for the
card). It also exposes a small authenticated write API for the card (rule
editing).

## Data model (config-driven)

- **Rooms**: registry (id, name). Initial set: bedroom, bathroom,
  hall+front door, living room, kitchen, garage. Not hardcoded.
- **Sensors**: each sensor is explicitly assigned to one room in config (link
  the HA sensor entity to the room). Any mix of FP2 / FP300 / other. A room is
  "occupied" if any of its assigned sensors reports presence. A room with zero
  sensors renders as a disabled "no sensor" tile.
- **Zones**: optional sub-zones per sensor/room (e.g. bed / walk-past).
- **Severity levels**: configurable list (default `normal`, `urgent`; optional
  `attention`). Each rule attaches to a level (never `normal`). A room's status
  is the highest level currently tripped.
- **Rules**: per-room (or per-zone) with condition + threshold + severity +
  enabled + persistent flag. Conditions in plain terms: "stay longer than X"
  (`dwell_gt`), "present but not moving longer than X" (`present_still_gt`),
  "in room after clock time" (`in_room_after`). Editable from the card (full
  fields, all caregivers) and from config. `persistent: true` means the rule
  keeps working even while multiple persons are detected.
- **Multi-person**: daemon computes `persons_present` and `multi_person` from
  (a) 2+ simultaneously occupied rooms and/or (b) FP300 target count ≥ 2,
  whichever the config enables per sensor, with debounce:
  - `multi_person_confirm` (default 5m): a second person counts only after being
    detected continuously for this long (handles momentary sensor overlap and a
    second person moving through and entering the FP300 view).
  - `single_person_confirm` (default 10m): after this long of single-person
    detection, return to single mode.
  - On returning to single mode, **all timers reset to 0**; paused trips do not
    become newly open.
  - Multi-person can itself become an alarm two ways (both configurable):
    (a) multiple persons present for longer than a configurable duration, and
    (b) multiple persons present between configurable hours (e.g. night).
- **Notifiers**: recipient list + platform(s), behind a notifier abstraction.

## Behaviour

- **Trip**: fire one notification to all listed people; room goes to the rule's
  level; alarm log entry created.
- **Clear**: when the condition resolves, clear silently (no second
  notification); the same rule may trip again later and fires again. Alarm log
  keeps both events.
- **Pause**: while `multi_person` is true, non-persistent rules are paused
  (trips recorded, not notified) and open alarms show a "paused" tag; persistent
  rules keep working.
- **No acknowledgement**: there is no ack action. A notification goes out and
  the conversation continues in the family group chat.

## Dashboard (custom Lovelace card)

- **Room grid**: one tile per configured room. The current/last-occupied room is
  highlighted with a live "since HH:MM · Nm" dwell counter and, if zoned, the
  active zone chip. Other tiles are muted with a subtle "last seen HH:MM". Tile
  border shows the room's highest tripped severity. Rooms with no sensor are
  disabled tiles.
- **Expandable room panel** (tap a tile): room state, the room's rules
  (editable: add/remove/change condition, threshold, severity, enabled,
  persistent), and a room-specific timeline of its occupied segments.
- **Activity timeline**: the day's movement history (room/zone changes with
  times and dwell), alarm events interleaved at fire time, and an alarm history
  section. Scrollable; if not, a rolling ~12h window so morning shows yesterday
  evening.
- **Filters**: chip buttons per room and per severity, plus "Alarms only".
  Whether filters are shown is configurable. Session-local.
- **Multi-person banner**: an icon (no emoji) + "N people home — alarms paused"
  when multi-person; alarms collapsed to paused.
- **Responsive**: desktop two-pane; tablet grid stacks; mobile single column
  with sticky "now" line, using container queries in the card's shadow DOM.
- **No emojis anywhere in the UI; icons are acceptable.**
- **Visual config editor**: a view (in the card or a sibling card) where rooms
  are tiles; add/remove rooms by name; attach sensors by picking HA entities
  from a dropdown; set zones and count_people per sensor; add rules with a
  condition dropdown (after time / longer than / still for longer than),
  time/threshold input, severity picker and persistent toggle; multi-person
  confirm/back_to_single/alarm_after/alarm_between as inputs; recipients as
  name + notifier picker. All edits write back to the daemon, which persists
  them to background YAML/JSON.

## Notifications

Fire once per trip; silent clear; re-trip fires; notify every listed person;
paused while multi-person (unless the rule is persistent). Reachability when
away: Tailscale (free) or a cheap domain.

## Left to the builder

- Config file schema + entity IDs.
- Custom card implementation; write-path API (authenticated) for rule editing.
- Timeline persistence format (SQLite vs HA recorder).
- Notifier platform chosen at deploy time.
- Exact "present but not moving" attribute from the FP2/FP300 (my call:
  presence detected but below the motion threshold).