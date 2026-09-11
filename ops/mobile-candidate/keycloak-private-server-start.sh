#!/bin/bash
set -euo pipefail
# Only the exclusive offline maintenance executor may launch this server.
# No import, public port or externally reachable HTTP listener is enabled.
[[ $# == 0 ]] || exit 64
IFS= read -r -n 65 -t 25 KC_DB_PASSWORD
[[ "$KC_DB_PASSWORD" =~ ^[a-f0-9]{64}$ ]] || exit 64
extra=''
if IFS= read -r -n 1 -t 2 extra; then
  exit 64
else
  result=$?
  [[ $result == 1 && -z "$extra" ]] || exit 64
fi
export KC_DB_PASSWORD
exec /opt/keycloak/bin/kc.sh start --cache=local --http-enabled=true --http-host=127.0.0.1 --http-relative-path=/ --hostname=http://127.0.0.1:8080
