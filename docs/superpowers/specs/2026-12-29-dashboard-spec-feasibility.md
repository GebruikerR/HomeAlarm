# Dashboard spec + feasibility (subagent)

## Input prompt (what I sent the subagent)

> You are a talented product/UI designer AND a Home Assistant custom-card
> (Lovelace, JS) engineer. You've been handed a rough list of UI requirements
> for a single custom dashboard card and asked to (a) flesh it out into a
> complete, concrete specification and (b) assess technical feasibility of each
> item. You will not be able to talk to the person who wrote it.
>
> Context: an elderly person is tracked through their home by Aqara mmWave
> presence sensors (one per room, plus an FP300 covering sub-zones). A
> background daemon (a custom HA add-on) records a timeline of room/zone
> changes, evaluates per-room rules with severity levels, and sends phone
> notifications to listed caregivers when a rule trips (fire once, silent
> clear, re-trip fires). The system is config-driven (rooms, sensors, zones,
> severity levels, rules, notifiers). The card reads the daemon's JSON / HA
> entities.
>
> The user's rough list (flesh out AND check feasibility of each):
> - Room card overview: overview of rooms with the current (or last) occupied
>   room highlighted. The highlighted card shows where the person is right now
>   and how long they've been there. Other room cards show the last time a
>   person was there, subtly (not attention-grabbing). Pressing/expanding a
>   card shows: the rules active for that room (editable here — add/remove
>   rule, change time), and a timeline specific to that room.
> - Activity timeline: the day's movement history (room/zone changes with
>   times); show alarms; filter buttons to filter on certain alarms / rooms.
> - A clear indication system that MULTIPLE persons are present, so that
>   alarms are paused.
> - Responsive/adaptive for mobile and desktop.
> - Custom Lovelace card (JS) reading the daemon's JSON / HA entities.
>
> Deliverable: 1) a refined, complete dashboard specification; 2) a technical
> feasibility assessment per item; 3) flag contradictions with the existing
> design (the design previously said "not multi-person tracking"; the new list
> adds multi-person detection to pause alarms); 4) ranked open questions only
> the user can answer.

---

## Subagent output

# 1. Refined dashboard specification — "Home Presence" card

One custom Lovelace card, read-mostly, built around the existing alarm-first
layout (Option 3 from the prior design doc) extended with the new requirements.

## 1.1 Room overview (room grid)

- One tile per configured room (bedroom, bathroom, hall+front door, living
  room, kitchen, garage), rendered from the daemon's room registry — never
  hardcoded.
- **Current room tile**: visually distinct — filled accent border/background,
  person icon, room name large, and a live "since HH:MM · 23m" dwell counter
  that ticks every minute client-side from the daemon's `since` timestamp. If
  the FP300 covers sub-zones, the tile shows the active zone ("bed zone") as a
  small chip.
- **Other room tiles**: muted. Each shows the last-visit time subtly — small
  gray text "last seen 14:02 (3h ago)", no borders, no icons beyond a faint
  room glyph. This satisfies "subtly, not attention-grabbing".
- **Rule status coloring** (independent of occupancy): tile border/accent shows
  the room's highest currently-tripped severity — gray/green = no active rule,
  amber = `urgent`, deeper amber/red = optional `attention` level if
  configured. A room can be vacant but still show an active alarm (e.g.
  "bathroom dwell >1h" trips at exit if unresolved).
- **Multi-person badge** (see 1.5): when multiple persons are present, every
  tile is dimmed slightly and a banner replaces the alarm emphasis.
- No room ever shows "occupied" without a sensor source; a room with zero
  sensors renders as a disabled tile labeled "no sensor".

## 1.2 Expandable room card (tap a tile)

Tapping a tile expands an inline detail panel (accordion under the grid, not a
modal — mobile-friendly):

- **Header**: room name, current state (occupied since HH:MM / last seen
  HH:MM), active zone if applicable, and the room's rules.
- **Rules list for that room**: each rule row shows condition ("dwell > 60m",
  "in bed after 09:30"), severity level, and enabled state.
  - **Editing**: "Add rule", "Edit", "Remove", and time/threshold pickers live
    here. This requires a write path back to the daemon (see feasibility §2).
    Edits are validated client-side (time format, threshold > 0, severity must
    be one of the configured levels) and the daemon re-validates; on rejection
    the panel shows the error inline and reverts.
- **Room timeline**: a filtered view of the day's movement — only segments where
  this room was occupied, each with entry time, exit time, and duration; the
  current segment labeled "now". Zoned segments (FP300) shown as sub-rows.
- **Alarms for that room**: fired/cleared events for rules in this room, same
  styling as the global alarm list.
- Collapse by tapping the tile again or an explicit ✕.

## 1.3 Activity timeline

- The full day's movement history as a vertical list: `07:10 → bedroom (9h
  12m)`, `16:22 → bathroom (38m)`, …, ending with the current location marked
  "now". Each row shows entry time and dwell duration; the FP300 zone changes
  appear as indented sub-entries.
- **Alarm markers inline**: alarm events are interleaved into the timeline at
  their fire time with a severity glyph (⚠ amber / 🔴), plus a separate "Alarm
  history" section listing fired time, clear time (or OPEN), rule name, and —
  once the ack write path exists — "ack by <caregiver> at HH:MM".
- Day boundary: shows today by default; if the daemon retains yesterday, a
  "‹ yesterday" toggle (open question Q4).

## 1.4 Filters

- A filter bar above the timeline: chip buttons per room (multi-select) and per
  severity level (urgent/attention), plus an "Alarms only" toggle.
- Active filters are highlighted chips; "Clear filters" resets. Filtering
  applies to the timeline list and alarm history; the room grid and "now"
  header are never filtered out.
- Filters are session-local (not persisted) — simplest and matches the rough
  list.

## 1.5 Multi-person indication

- The daemon computes `persons_present` (count of distinct tracked persons
  currently detected) and `multi_person` (bool).
- When `multi_person` is true:
  - A persistent banner at the top of the card: "👥 2 people home — alarms
    paused", styled distinctly from alarms (blue/neutral, not amber).
  - The alarm banner collapses open alarms into a "paused" state: open alarms
    show a "paused" tag instead of pulsing/highlighted; new trips are recorded
    but not notified (daemon-side behavior).
  - The current-room tile shows both occupants if the daemon identifies them
    ("Alice, Bob"); if it only counts, it shows "2 present".
- When it flips back to one person, the banner disappears and any alarms that
  tripped while paused are shown as newly open.

## 1.6 Responsive behavior

- **Desktop (≥ 900px)**: room grid as a 3–4 column tile matrix on the left;
  right rail with "now" header, alarm banner, and timeline. Two-pane, no
  scrolling of the whole card.
- **Tablet (600–900px)**: grid collapses to 2 columns; rail stacks below the
  grid.
- **Mobile (< 600px)**: single column, order: multi-person/alarm banner →
  current-room tile (full width, the "now" anchor) → filter bar → timeline →
  expandable room details on tap. Grid tiles become 2-column compact tiles;
  expanded room panel takes the full width. Sticky "now" line at top while
  scrolling the timeline. No horizontal scroll anywhere; all tap targets ≥ 44px.
- Implemented with CSS container queries inside the card's shadow DOM (not
  media queries), so the card adapts to its Lovelace column width, not just the
  viewport.

# 2. Technical feasibility per item

| Item | Difficulty | Mechanism / notes |
|---|---|---|
| Room grid + highlight + dwell timer | Easy | Card renders from daemon JSON (`rooms[]`, `current`, `since`). Dwell computed client-side from `since`, re-rendered every 60s. |
| Subtle "last seen" on other tiles | Easy | Pure rendering from `last_seen` per room. |
| Timeline with dwell + zone sub-rows | Easy | Daemon already records room/zone change events with timestamps. |
| Alarm list + inline markers | Easy | Daemon writes alarm log (fired/cleared/open) to JSON; card renders. |
| Filters (rooms, severity, alarms-only) | Easy | Pure client-side filtering of the in-memory event list. |
| Responsive/adaptive layout | Easy, one caveat | Shadow-DOM CSS + container queries; test at 320px and 2-column. |
| Expandable room card (accordion) | Easy | Local card state (`expandedRoom`), re-render on tap. |
| In-card rule editing | Hard — main new work | Needs a write path card → daemon. Prefer (a) daemon HTTP/WS API with a token in card config; (b) HA websocket custom command; (c) HA input entity the daemon watches. Must handle validation, concurrency (config version), optimistic UI + rollback. |
| Acknowledge alarms from card | Medium | Same write path, smaller scope: `POST /alarm/{id}/ack`; daemon persists ack + who. |
| Multi-person detection | Medium — sensor-constrained | One sensor/room counts rooms, not people; FP300 target counting unreliable for two stationary people, can't tell who. Realistic: `multi_person = (occupied rooms ≥ 2)` or FP300 targets ≥ 2, per config. Pausing is daemon-side; card renders the flag. Identity best-effort. |
| Custom card reading daemon JSON | Easy | Card fetches JSON over HTTP or reads HA entities. Recommend entities for glance state + JSON for timeline/alarms. |
| Room registry as config-driven tiles | Easy | Card renders whatever rooms the daemon reports. |

# 3. Contradiction with the existing design

The design's non-goals say "Not multi-person tracking (one elderly person)."
The new requirement adds multi-person detection to pause alarms. Resolution
(recommended): amend the non-goal to "Not multi-person identification/tracking
— multi-person detection (count ≥ 2) is supported and pauses alarms; who the
second person is may be unknown." The daemon data model needs one new field
(`persons_present` / `multi_person`) and the alarm pipeline a pause branch.

Secondary tension: the rough list wants in-card rule editing while the design
said config-file only. The new list wins; the daemon remains the single owner of
config with the card as a validated writer.

# 4. Open questions for the user, ranked

1. Multi-person semantics: 2+ rooms occupied, 2+ FP300 targets, or both? Does
   pausing mean no notifications only, or also no new alarm-log entries?
2. Rule editing scope: which fields editable (threshold time only, or also
   condition type, severity, enabled)? Who may edit?
3. Acknowledge from card? Yes/no, and is ack required to close or informational?
4. Timeline retention: today only, or yesterday/toggle? Who clears at midnight?
5. Second-person identity: show who, or is "2 present" enough?
6. Data source split: glance state from HA entities + JSON for timeline/alarms?
7. Filter persistence: session-local fine, or persisted per-caregiver?
8. FP300 zone display: zone chips on tiles + sub-rows, or zones internal only?