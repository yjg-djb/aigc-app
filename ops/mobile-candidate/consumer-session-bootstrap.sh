#!/bin/bash
set -euo pipefail
# Caller must verify the stopped runtime and unique database writer before invoking.
# This helper alone is not a maintenance entry point or an authorization check.
[[ $# == 1 && "$1" =~ ^session-maintenance-[a-f0-9]{24}$ ]] || exit 64
IFS= read -r -n 65 -t 25 KC_DB_PASSWORD
IFS= read -r -n 65 -t 25 IDO_TEMP_ADMIN_SECRET
[[ "$KC_DB_PASSWORD" =~ ^[a-f0-9]{64}$ && "$IDO_TEMP_ADMIN_SECRET" =~ ^[a-f0-9]{64}$ ]] || exit 64
extra=''
if IFS= read -r -n 1 -t 2 extra; then
  exit 64
else
  # Accept EOF only. A timeout or partial trailing input must not start Keycloak.
  result=$?
  [[ $result == 1 && -z "$extra" ]] || exit 64
fi
export KC_DB_PASSWORD IDO_TEMP_ADMIN_SECRET
exec /opt/keycloak/bin/kc.sh bootstrap-admin service --client-id "$1" --client-secret:env=IDO_TEMP_ADMIN_SECRET --no-prompt
