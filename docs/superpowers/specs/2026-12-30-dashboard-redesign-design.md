# Home Alarm dashboard redesign — design

Date: 2026-12-30
Status: approved in conversation (see plan for tasks)

## Intent and why

The add-on's sidebar page stacks the dashboard card and the whole settings
editor vertically, always both visible. The editor's "available sensors" pool
dumps every unassigned HA entity — hundreds of `update.*`, `button.*`,
`number.*`, `select.*` chips — as monospace chips, which reads as noise. The
add-on also seeds an empty config on first boot (`_seed_default_config` in
`homealarm/__main__.py` declares no sensors), so a fresh HA install shows every
room tile as "no sensor" and an empty timeline: it looks broken because it is
broken. The page hardcodes a white background and light text, so it breaks
under HA's dark theme.

## Goals

- One page, two tabs: **Dashboard** (default) and **Settings**. The editor is
  never stacked under the dashboard.
- Dashboard tiles show real presence state (colored dot, name, since/last
  seen), current room highlighted, timeline beside the grid on wide screens,
  filters as chips.
- Settings editor: sensor pool filtered to `binary_sensor` entities with a
  search box and a "show all entities" toggle; clicking a chip adds the
  sensor; Rules / Severity levels / Multi-person / Recipients become
  collapsible sections.
- Works out of the box: when the config has no sensors, discovery adopts
  discovered presence sensors on first boot so the dashboard shows real data.
- Dark-theme aware page and cards.

## Non-goals

- No build step, no framework: the cards stay vanilla-JS shadow-DOM custom
  elements served by the daemon.
- No change to the daemon API contract (endpoints, payloads, 409 semantics).
- No Lovelace changes beyond the add-on page; the card keeps working when
  embedded in a Lovelace dashboard.

## Constraints

- Python: pytest (`python -m pytest tests/ -v`). JS: `node --test
  tests/card.test.js tests/card-config.test.js`.
- Keep the existing 409 refetch-and-retry write logic in both cards.
- Keep container-query responsiveness (single column under 600px).
- HA ingress does not inject HA's CSS variables into the daemon's page, so
  dark mode comes from `prefers-color-scheme`.

## Approaches considered

1. **Restyle in place, keep the vertical stack.** Cheapest, but the entity
   wall still sits under the dashboard and the page still reads as two tools
   glued together. Rejected.
2. **Two pages under ingress.** Ingress serves one page per add-on; splitting
   would need a second ingress entry or a router the daemon doesn't have.
   Rejected.
3. **Tabs on one page.** The daemon already serves one HTML document; a tab
   bar that shows one custom element at a time keeps both cards, kills the
   wall-under-dashboard problem, and needs no routing. Chosen.

## Decisions (my calls, correctable)

- Adoption heuristic: entity ids starting with `binary_sensor.` whose id
  contains "presence", whose area is discovered and not ignored. Matches the
  four sensors the repo config already lists; the editor remains the way to
  override anything.
- Pool default list: `binary_sensor.` entities only; search filters by
  substring; "show all entities" checkbox reveals the rest.
- Dark theme via `@media (prefers-color-scheme: dark)` overriding the page's
  CSS variables; cards already read variables with fallbacks.
- Add-on version bump 0.1.9 → 0.1.10 with this change (patch bump per the repo's convention; the version is the maintainer's call, not the plan's).