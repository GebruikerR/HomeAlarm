#!/bin/sh
# HA add-on entrypoint: config lives in the add-on's /config directory;
# HA_BASE_URL and HA_TOKEN are provided by the add-on options.
exec python3 -m homealarm \
  --config "${HOMEALARM_CONFIG:-/config/homealarm.yaml}" \
  --host 0.0.0.0 \
  --port "${HOMEALARM_PORT:-8300}"