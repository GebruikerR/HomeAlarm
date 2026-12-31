# React dashboard: native shadcn styling via preset b1Zh6ud3g

Date: 2026-12-31
Branch: `feat/react-standalone-dashboard` (same branch, per request)

## Intent and why

The standalone React dashboard (`ui/`) was built with hand-rolled shadcn-style
components (radix-based, old "default" look: rounded buttons, `h-10`,
ring-offsets) on a zinc token set, plus ad-hoc styling that is not shadcn at
all: rounded-full filter pills toggled with `border-primary text-primary`, an
inline `borderColor` on room tiles, `bg-green-500`/`bg-gray-400` status dots,
raw `div`s where `Card`/`Alert` belong, and a dead legacy `ui/styles.css`
nothing imports. The user wants the dashboard to use the shadcn preset
`b1Zh6ud3g` and "as much native shadcn styling as possible".

The preset decodes (shadcn CLI `preset decode b1Zh6ud3g`) to: style **lyra**,
base color **neutral**, theme **blue**, chart color blue, font **Inter**,
radius default (0.625rem), icons lucide. Lyra's signature is sharp corners
(`rounded-none` buttons, compact `h-8`/`h-7` sizes, `text-xs`).

## Goals

- The dashboard renders with the preset's exact theme tokens and Inter font.
- Dashboard pieces are built from native shadcn components and tokens instead
  of ad-hoc classes: room tiles as `Card`s with `Badge` zones and
  token-colored status dots; filters as native `Toggle` chips; the error line
  and the multi-person banner as `Alert`s; timeline rows divided by
  `Separator`; the room panel as a `Card`.
- The hand-rolled radix components are replaced by the preset's native
  lyra-style components (base-ui based) for everything the dashboard uses:
  button, card, badge, alert, tabs, toggle, select, checkbox, scroll-area,
  separator, skeleton, label, input.
- Dark mode keeps working under HA ingress (which injects no CSS variables):
  the native `.dark` class variant, toggled by a tiny inline script in
  `index.html` from `matchMedia("(prefers-color-scheme: dark)")` with a
  change listener, so it applies before first paint.
- `ui/styles.css` (dead legacy) is deleted.
- Existing tests keep passing: `App.test.tsx` (tab structure,
  `#pane-dashboard` not hidden) and `Banner.test.tsx` (`role="alert"` present
  only when `multi_person`). CI's `npm run typecheck` and `npm run build`
  stay green.

## Non-goals

- No change to the daemon, API, config schema, or the Lovelace card.
- The Settings tab keeps mounting the legacy config editor
  (`card/config-editor.js`) — replacing it is phase 2, not this change.
- No version bump, tag, or release (user's decision, per AGENTS.md).
- No new features; this is styling and component-native restyling only.

## Anti-goals

- Do not keep the old rounded/ring-offset component look "for compatibility".
- Do not introduce custom CSS beyond the preset's `index.css` and the alarm
  level accent tokens; no new hand-rolled component variants.
- Do not drop the alarm level colors: green/amber/red stay as semantic
  tokens (`--level-normal/-urgent/-attention`) because they are severity
  semantics, not theme.

## Constraints

- The daemon serves `ui/dist` (auto-detected from the working directory);
  the build must keep producing a working bundle.
- New runtime deps are allowed in `ui/package.json`; the radix packages
  (`@radix-ui/react-*`) are removed once nothing imports them.
- HA ingress injects no CSS variables and serves the page inside its own
  chrome — the page must style itself entirely from its own CSS.
- CI (`.github/workflows/ci.yml`) runs `node --test tests/card.test.js
  tests/card-config.test.js`, `cd ui && npm run typecheck`, `npm run build`,
  and pytest; the PR must be green.
- Work lands on the existing branch via commits and a PR; never merge.

## Approaches

1. **Full native migration (chosen).** Adopt the preset's generated CSS and
   Inter font verbatim; swap the hand-rolled components for the preset's
   native lyra ones; rebuild the dashboard pieces on native components and
   tokens; dark mode via the `.dark` class + inline script. Bigger diff, new
   deps (`@base-ui/react`, `shadcn`, `tw-animate-css`,
   `@fontsource-variable/inter`, `cn`), touches the two component tests.
   Chosen because the user asked for "as much native shadcn styling as
   possible" and this is the only option that actually renders the preset.
2. **Theme swap only (rejected).** Keep the radix components and classes,
   swap only the token values and add Inter. Smaller diff, but the components
   keep the old rounded look — not lyra — and the ad-hoc styling stays.

## The how, as decided

- Preset CSS taken from a scratch project initialized with
  `shadcn init -t vite -p b1Zh6ud3g` (the site renders presets
  client-side, so this is the exact generated output): neutral tokens, blue
  primary `oklch(0.488 0.243 264.376)` light / `oklch(0.424 0.199 265.638)`
  dark, chart-1..5 blues, radius scale `sm = radius*0.6 … xl = radius*1.4`,
  `--font-sans: 'Inter Variable', sans-serif`, `@custom-variant dark
  (&:is(.dark *))`, base layer `* { @apply border-border outline-ring/50 }`.
- The preset's alarm-level accent tokens are kept alongside, in both light
  and dark blocks, unchanged from today.
- Dark mode: inline script in `ui/index.html` sets `document.documentElement
  .classList` from `matchMedia`, listens for changes; no `.dark` class in the
  served HTML initially (script runs before the module bundle).
- `cn` comes from the `cn` package as the preset does; `lib/utils.ts` is
  removed if nothing else uses it.
- Room tile: a `Card` wrapping a full-area button (keyboard accessible),
  status dot colored by tokens (`bg-primary` current, level/`bg-green-500`
  occupied, `bg-muted-foreground/40` empty), zones as `Badge`s, severity via
  the level tokens not inline styles.
- Filters: native `Toggle` (or `ToggleGroup`) chips using `variant` states
  instead of `border-primary text-primary` overrides.
- Error line: `Alert` variant `destructive`; Banner: `Alert` (keeps
  `role="alert"` so `Banner.test.tsx` passes unchanged).

## Left to the builder

- Exact component set pulled from the registry and any props adaptations the
  base-ui primitives need (e.g. `Toggle`'s `pressed` vs the current
  boolean filters).
- Whether `RoomTile` stays a `<button>` wrapping a `Card` or becomes a `Card`
  with a button overlay — both keyboard-accessible; pick the simpler.
- Test updates needed where component internals change (only if a test pins
  something that legitimately changes; the two pinned behaviors above must
  not).
- Final visual polish pass against the preset's look (spacing, type scale).