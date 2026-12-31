# Local development loop

The add-on workflow (push to GitHub, new release, update the add-on in HA)
is the *deployment* path — development does not need it. The card is vanilla
ES-module JS with no build step, and the daemon already serves the working
tree, so fast iteration is a matter of pointing things at the repo instead
of the release.

Run all commands from the project root.

## Tier 0 — standalone page (no HA/Lovelace involved)

The daemon serves two things that make this the fastest card loop:

- `/` — a standalone dashboard page that renders both cards in place, with
  the API token injected server-side (the same page the add-on's ingress
  opens).
- `/card/*.js` — the working-tree `card/` files, served read-only with
  `Access-Control-Allow-Origin: *`. Edits are picked up on the next request;
  no restart.

```
python -m homealarm --config config.dev.yaml
```

`config.dev.yaml` is a local, gitignored copy of `config.example.yaml` —
replace the example's placeholder sensor ids with real ones from your HA (a
running daemon lists them at `GET /sensors`). The daemon reads `.env`
(gitignored) for `HA_BASE_URL` and `HA_TOKEN`, so it polls the **live HA**
and the page shows real data. Open `http://localhost:8300/`, edit
`card/*.js`, refresh.

Caveats:

- **Write-back collision:** every poll the daemon writes `sensor.homealarm`
  and `binary_sensor.homealarm_multi_person` to HA. If the production add-on
  runs at the same time, the two daemons overwrite each other's values there
  every 15 s. There is no flag to disable write-back — run one or the other.
- ES-module caching: `/card/` responses carry no `Cache-Control`, so a plain
  refresh may serve the old module. Use a hard refresh (Ctrl+Shift+R) or
  DevTools → Network → Disable cache.
- Card writes (`POST /rules`, `POST /config`) persist to the local config
  file passed via `--config`, not to the production add-on's config. Fine
  for UI work; do not expect edits to carry over to production.
- Notifications stay quiet: `config.example.yaml` declares recipients but no
  `notifiers:` platforms, so sends fail and are only logged. Adding platforms
  to a dev config would make the dev daemon send real notifications.
- The API implements GET/POST only; `curl -I` (HEAD) answers 501. Use GET.
- Stop the daemon with Ctrl+C in its console.

## Tier 1 — iterate inside the real Lovelace dashboard

Keep the Tier 0 daemon running and point a **dev copy** of the production
dashboard at it (Settings > Dashboards > duplicate, then Edit > Resources):

- Register the four card files as
  `http://<vm-ip>:8300/card/homealarm-card.js` (and `helpers.js`,
  `config-editor.js`, `config-helpers.js`) — CORS is already `*`.
- Set the cards' `api_base` to `http://<vm-ip>:8300`.

Edit a card file, hard-refresh the HA tab. Keep the production dashboard's
resources on `/local/*` so the two never interfere.

Notes:

- Lovelace resources are fetched by the **browser**, not by HA: the browser
  must be able to reach the dev VM (LAN IP; Tailscale IP when testing from a
  phone on the tailnet). Allow inbound TCP 8300 in Windows Firewall.
- HA is plain HTTP on the LAN, so `http://` resources are not blocked as
  mixed content. Behind an HTTPS frontend they would be.

## Tier 2 — auto-reload (save → page reloads itself)

Run a LiveReload server next to the daemon (npm package `livereload`):

```
npx livereload -p 35729 --cors -e js card/
```

Add one more Lovelace resource to the dev dashboard:
`http://<vm-ip>:35729/livereload.js`, registered as a **Traditional**
resource (it is a classic script, not a module). Saving any watched card
file now reloads the open HA page automatically.

Remove this resource before shipping or demoing the dashboard. If the
traditional resource misbehaves, fallbacks are a browser-sync proxy in front
of HA, or a small zero-dependency Node watcher that pushes reloads over
Server-Sent Events.

## Daemon (Python) changes

Same loop: run the daemon locally, restart is Ctrl+C + rerun. There is no
add-on watch/dev mode — add-on updates always pull a fresh image from a
GitHub release — and that is exactly what this loop bypasses.

## Before shipping

Switch the dashboard's resources back to `/local/*` (the add-on's `run.sh`
republishes `card/*.js` into HA's `www` folder at startup), remove any
livereload resource, and cut the release as usual.