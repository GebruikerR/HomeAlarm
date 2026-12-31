#!/bin/sh
# HA add-on entrypoint.
#
# Options entered in the add-on UI live in /data/options.json; the daemon's
# state (config + SQLite db) lives in /data so it survives restarts. HA
# credentials and the API token are handed to the daemon as environment
# variables. The card is served by the daemon at /card/ and, when HA's
# config folder is mounted, also published into /config/www so it is
# available same-origin at /local/*.js.
set -e

OPTIONS=/data/options.json
if [ -f "$OPTIONS" ]; then
  eval "$(python3 - <<'PY'
import json, shlex
o = json.load(open("/data/options.json"))
env = {
    "HA_BASE_URL": o.get("ha_url") or "",
    "HA_TOKEN": o.get("ha_token") or "",
    "HOMEALARM_API_TOKEN": o.get("api_token") or "homealarm",
    "HOMEALARM_POLL_INTERVAL": str(o.get("poll_interval") or 15),
}
for k, v in env.items():
    print("export %s=%s" % (k, shlex.quote(str(v))))
PY
)"
fi

# Best-effort: publish the card into HA's www folder when that folder is
# present and writable, so the Lovelace resources can use /local/*.js
# (same-origin, no CORS). Skipped silently otherwise; /card/ still works.
if [ -d /config ] && [ -w /config ]; then
  mkdir -p /config/www 2>/dev/null || true
  for f in /app/card/*.js; do
    [ -f "$f" ] && cp -f "$f" /config/www/ 2>/dev/null || true
  done
fi

exec python3 -m homealarm \
  --config "${HOMEALARM_CONFIG:-/data/homealarm.yaml}" \
  --host 0.0.0.0 \
  --port "${HOMEALARM_PORT:-8300}" \
  --ui-dir /app/ui/dist
