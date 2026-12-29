# Dashboard Card Design — "Home Presence" (subagent options)

## Input prompt (what I sent the subagent)

> You are a talented product/UI designer specializing in Home Assistant Lovelace dashboards. You've been handed a set of functional requirements for a single custom dashboard card and asked to design it. You will not be able to talk to the person who wrote the requirements.
>
> Context: an elderly person is tracked through their home by Aqara mmWave presence sensors (one per room, plus an FP300 that can cover sub-zones). A background daemon records a timeline of room/zone changes and evaluates per-room rules; when a rule trips, listed caregivers get a phone notification.
> The system is config-driven (rooms, sensors, zones, severity levels, rules, notifiers).
>
> Functional requirements for the dashboard card (do NOT import anything from an old mockup — design fresh):
> - Show where the person is right now and how long they've been there.
> - Show the day's movement history (room/zone changes with times).
> - Show alarms: which fired, when, and whether resolved.
> - Show per-room status relative to its rules/thresholds.
> - Must be responsive/adaptive for mobile (phone) as well as desktop.
> - It is a custom Lovelace card (JS) reading the daemon's JSON / HA entities.
> - OPEN (do not decide, present as variants): whether a caregiver can acknowledge alarms from the card; whether rooms/rules/recipients are editable from the card or only via config file.
>
> Deliverable: 2-3 distinct, concrete dashboard layout options. For each: a short name, an ASCII/text sketch of the layout, what it shows and how it functions, what it trades off, and how it adapts to mobile. Then recommend one and say why. Keep it tight and visual.

---

## Subagent output

Source: fresh design subagent, 2026-12-29. Designed from the functional requirements only; nothing carried over from the discarded mockup.

Three options, all one custom Lovelace card, all reading the daemon JSON (rooms, current location + since, timeline, alarms, per-room rule status).

## Option 1 — "Now / Timeline / Alarms" (stacked panels)

```
┌─────────────────────────────────────────────┐
│  ● Living room          present since 14:02 │
│    (FP300 · bed zone: vacant)               │
├─────────────────────────────────────────────┤
│  TODAY'S MOVEMENT                           │
│  07:10  bedroom        (9h 12m)             │
│  16:22  bathroom       (38m)                │
│  17:00  kitchen        (51m)                │
│  17:51  living room    (now)                │
─────────────────────────────────────────────
│  ALARMS                          [2 open]   │
│  ⚠ bathroom dwell >1h   16:22–17:00  cleared│
│  ⚠ living room still >2h 18:05        OPEN  │
─────────────────────────────────────────────┘
```

- **Shows:** big "where now + how long" header; scrollable day timeline with dwell durations; alarm log with fired time, clear time, open/closed state; per-room status is implied by header + alarm list.
- **Functions:** pure read-only display. Timeline scrolls; alarms sort open-first.
- **Trades off:** no per-room grid — you can't see all rooms' rule state at a glance; you must scroll to the alarm list.
- **Mobile:** natural single column; header stays sticky, timeline and alarms scroll. Nothing to reflow.

## Option 2 — "Room Grid First" (status matrix + side rail)

```
┌──────────────────────┬──────────────────────┐
│ ROOM STATUS          │ ALARMS               │
│ ─────┬───────────  │ ⚠ still >2h  18:05   │
│ │bedroom│ ok 9h12m│  │   OPEN               │
│ ├────┼──────────┤  │ ⚠ dwell>1h 16:22 cl. │
│ │bath   │ ok 38m  │  ├──────────────────────┤
│ ├────┼──────────┤  │ NOW                  │
│ │kitchen│ ok 51m  │  │ ● living room        │
│ ├────┼──────────┤  │   since 17:51 (23m)  │
│ │hall   │ vacant   │  ├──────────────────────┤
│ │garage │ vacant   │  │ TIMELINE (today)     │
│ └────┴──────────┘  │ 07:10 bedroom  9h12m │
│                      │ 16:22 bathroom  38m  │
│  colors: green=ok,   │ 17:00 kitchen   51m  │
│  amber=rule tripped  │ 17:51 living (now)   │
──────────────────────┴──────────────────────┘
```

- **Shows:** every room as a tile with its highest-tripped severity color and dwell time; alarms rail on the right; current location and timeline below.
- **Functions:** room tiles are the primary glance target (caregiver checks "is every room okay?"). Tile color = highest active rule level. Read-only.
- **Trades off:** most information-dense but busiest; on a phone the grid becomes the bottleneck. Timeline is the least prominent.
- **Mobile:** grid collapses to 2-column tiles; rail stacks under the grid; timeline becomes a collapsible "Today" section. Works, but the grid eats the first screen.

## Option 3 — "Alarm-First Triage" (status banner + collapsible sections)

```
┌─────────────────────────────────────────────┐
│ ⚠ 1 OPEN ALARM — living room still >2h      │
│    fired 18:05 · not resolved               │
├─────────────────────────────────────────────┤
│ ● Living room · since 17:51 (23m)           │
├─────────────────────────────────────────────┤
│ ▸ Rooms (6)      ▸ Today's timeline (4)     │
│ ▸ Alarm history (2)                         │
─────────────────────────────────────────────┘
```

- **Shows:** a persistent alarm banner whenever anything is open (room, rule, fired time, resolved state); current location always visible; everything else collapsed behind expandable sections.
- **Functions:** triage-first. When all clear, the banner disappears and the card reduces to a calm "now" line. Rooms/timeline/history are one tap away, not competing for attention.
- **Trades off:** hides detail by default — a caregiver who wants the full picture must expand; room-rule status is only visible inside the Rooms section.
- **Mobile:** ideal — banner + current location fit one thumb-reach screen; sections expand in place; no horizontal scroll anywhere.

## Open variants (not decided here)

- **Alarm acknowledgement from card:** Variant A — read-only log (alarm list shows OPEN/cleared only). Variant B — each open alarm gets an "Ack" button that writes an ack timestamp back to the daemon JSON; card shows "ack by @name at HH:MM". A is simpler and matches the daemon's silent-clear model; B adds a write path the daemon must persist.
- **Editing rooms/rules/recipients:** Variant A — config-file only; card shows a small "edit in config" hint linking to the YAML. Variant B — card gets an edit mode (add room, tweak threshold, toggle recipient) writing back to the daemon config. A fits the "config edit, not new logic" constraint; B is more work and needs validation.

## Recommendation

**Option 3, "Alarm-First Triage," with acknowledgement Variant B and editing Variant A (config-file only).**

Why: the card's job for an elderly caregiver is answering "is anything wron*right now*?" in one glance, on a phone, often at 2 AM. Option 3 puts the answer (banner) first, keeps current location always visible, and hides the rest until needed — the least cognitive load per screen. Option 1 buries alarms below the timeline; Option 2 optimizes for density over urgency. Acknowledgement (B) is worth the small write path because an unacked open alarm is the single most important state; room/rule editing stays in the config file, which honors the data-driven constraint and keeps the card read-mostly and simple.