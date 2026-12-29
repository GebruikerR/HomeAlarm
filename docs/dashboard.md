# Lovelace dashboard wiring

How to add the home alarm card and its visual config editor to a Lovelace
dashboard. The card is vanilla JS (no build step): you register the files as
Lovelace resources and reference them from a dashboard card.

## 1. Register the resources

HA > Settings > Dashboards > (your dashboard) > Edit > Resources > Add
resource, and add each file (or copy the files into HA's `www` folder and
reference them there, e.g. `/local/homealarm-card.js`):

- `/local/homealarm-card.js` — the presence card (imports `helpers.js`)
- `/local/helpers.js` — its helper module
- `/local/config-editor.js` — the visual config editor (imports
  `config-helpers.js`)
- `/local/config-helpers.js` — the editor's helper module

The card and editor must be able to resolve their sibling helper modules, so
keep the two files of each pair in the same directory.

## 2. Add the cards

Add a `homealarm-card` card for presence/rules/timeline and a
`homealarm-config` card for the visual editor. A ready-made dashboard with
both cards is in `docs/dashboard.example.yaml`.

### Card options (`homealarm-card`)

| Option        | Default | Meaning                                              |
|---------------|---------|------------------------------------------------------|
| `api_base`    | `""`    | Daemon base URL, e.g. `http://homeassistant:8300`.   |
| `refresh`     | `10`    | Poll interval in seconds.                            |
| `show_filters`| `true`  | Show the timeline filter controls.                   |
| `token`       | `""`    | Bearer token for write endpoints (POST /rules, /config). |

The card reads `GET /state`, `GET /timeline`, and `GET /config`, and writes
rule edits back through `POST /rules` and `POST /config` with the bearer
token. A stale `config_version` is answered with 409: the card refetches
`/config`, retries the edit once, then reverts to the server state.

### Editor options (`homealarm-config`)

| Option     | Default | Meaning                                    |
|------------|---------|--------------------------------------------|
| `api_base` | `""`    | Daemon base URL.                           |
| `token`    | `""`    | Bearer token for the whole-config write.   |

The editor reads `GET /config` and `GET /sensors`, validates every edit
locally, and writes the whole config back through `POST /config`; the same
409 stale-version handling applies (refetch, retry once, then revert).

## 3. Remote access

From a phone outside the LAN, point `api_base` at the laptop's Tailscale IP
or MagicDNS name (Tailscale is free and needs no recurring cost), or at a
cheap domain fronted by a reverse proxy. The phone must be able to reach the
daemon's port (default 8300).