# Design: environment sensors, high-temp warning, native settings editor

## Intent and why

Three related additions that land on the existing dashboard branch / PR:

1. **Native settings page** — full replacement of the legacy Lovelace config
   editor (`card/config-editor.js`) mounted in the Settings tab. The UI
   already carries an unmounted data layer for exactly this
   (`ui/src/rules.ts`: `configToForm`, `formToConfig`, `validateForm`).
2. **Environment readings** — the daemon currently reads presence binary
   states only. It must also pick up numeric climate sensors
   (temperature / humidity / illuminance) that Home Assistant has assigned to
   rooms, so the dashboard can show lux on each room card and the average
   temperature and humidity across all sensors that report them.
3. **High-temperature warning rule** — a new rule condition, configured in
   the settings page, evaluated against the room's temperature sensors, that
   fires/clears/notifies like the existing presence rules and is shown on the
   dashboard **subtly, next to the existing UI** (no new banner).

## Decisions (user)

- Settings scope: **full native replacement** of the legacy editor
  (rooms & sensors, rules, levels, multi-person, recipients).
- Rule temperature source: **highest reading** among the room's temperature
  sensors.
- Dashboard display of the warning: **subtle, next to existing UI** — a small
  level-colored badge on affected room tiles plus a muted chip in the header
  status line. No alert banner.

## Daemon

### One fetch per poll

`HAClient.get_states` already downloads the full `/api/states` list and throws
away everything but the requested booleans. Add `HAClient.get_all_states()`
returning the raw list; the main loop fetches once and derives both presence
booleans and environment readings from it (`FakeHA` implements the new method
the same way).

### Environment derivation

New helper (state.py or a small `environment.py`): given the raw states list
and the discovered sensor→room map, keep entities whose `attributes.device_class`
is one of `temperature`, `humidity`, `illuminance` and whose `state` parses as
a number.

- Per room (area-mapped sensors only): `RoomEnv(temperature=max,
  humidity=mean, lux=mean)`.
- Global: `avg_temperature` = mean over **all** numeric temperature sensors,
  `avg_humidity` likewise — "all sensors that show it", area or not.

`Snapshot` gains `room_env: dict[str, RoomEnv]`, `avg_temperature: float |
None`, `avg_humidity: float | None`, all defaulted so existing constructions
and tests keep loading.

### High-temp rule

- Friendly syntax (additive, old configs keep loading):
  `when: hotter than 28°` (also plain `28`, and one decimal place allowed).
- `config.py`: `_WHEN_HOTTER` regex; `_parse_when` returns degrees; `Rule`
  gains `degrees: float | None = None`; `_when_string` emits
  `hotter than {degrees:g}°`; `dump_config` round-trips it.
- `rules.py`: `temp_gt` branch in `_condition_holds` —
  `snapshot.room_env[room].temperature > rule.degrees`, None-safe. Fire /
  silent-clear / notify reuse the existing trip machinery untouched.

### API

`/state` gains, additively:

```json
{
  "environment": { "kitchen": { "temperature": 23.4, "humidity": 51, "lux": 142 } },
  "avg_temperature": 21.7,
  "avg_humidity": 49.5
}
```

Per-room `temperature` is the max (the rule's source); `humidity`/`lux` are
means. Alarms keep their current shape; the UI recognises temp alarms by
parsing the rule's `when` string with `parseWhen` (which gains the `hotter
than` case) — no store/schema change.

## UI

- `types.ts`: `StatePayload` gains `environment`, `avg_temperature`,
  `avg_humidity`.
- `rules.ts`: `temp_gt` in `ParsedWhen`/`RuleForm`, `WHEN_HOTTER` regex,
  `whenString`, `parseWhen`, `validateForm` (degrees must be > 0),
  `configToForm`/`formToConfig` handle degrees.
- **RoomTile**: a muted `142 lx` line when the room has a lux reading; when an
  active alarm in the room parses to `temp_gt`, a small `Badge` in the alarm
  level color on the tile.
- **Dashboard header**: next to the existing status line, muted
  `21.7° · 49%` averages; when temp alarms are active, a muted chip
  `high temp: Keuken, Gang` with a level-colored dot. Subtle by design.
- **Settings.tsx** (new, replaces `LegacyConfigEditor`): native Card sections
  — Rooms & sensors (entity list with room Select, zones input, count-people
  Checkbox, remove; add-sensor Select fed by `GET /sensors`; ignore-room
  checkboxes), Rules (room Select, condition Select incl. `hotter than`,
  value input per condition, level Select, enabled/persistent Checkboxes,
  remove, add), Levels (chips + add), Multi-person (confirm / back-to-single /
  alarm-after / alarm-between), Recipients (name + platform Select, add/remove).
  Load `GET /config`; validate with `validateForm`; save `POST /config` with
  `config_version`; on 409 refetch; success/error surfaced inline.
- `ui/index.html`: drop the inline `import "../card/config-editor.js"`
  module script; `App.tsx` mounts `<Settings />`. `card/config-editor.js`
  stays in the repo (the daemon's `/classic` legacy page still uses it).

## Tests

- pytest: `when: hotter than …` parse/dump round-trip; old configs still
  load (`test_config_compat.py` untouched and green); `temp_gt` holds and
  silently resolves against `room_env`; environment derivation (device_class
  filter, non-numeric states skipped, unmapped entities, max/mean semantics);
  `/state` carries the new fields.
- ui: `rules.test.ts` gains hotter-than cases; new `Settings.test.tsx`
  (sections render from a fetched config, save posts the form, validation
  blocks save); existing `App.test.tsx` / `Banner.test.tsx` stay green
  (tab ids and `role="alert"` semantics unchanged).

## Non-goals

- No Lovelace card changes; no daemon write-back changes; no timeline UI
  changes beyond what already exists; no version bump or release (user's
  decision); the `/classic` page keeps the legacy editor.