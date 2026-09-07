#!/bin/bash
set -euo pipefail
# Only fixed 64-hex synthetic passwords are accepted; no eval, tracing or credential output.
secret_line() {
  local value
  IFS= read -r -t 25 value
  [[ "$value" =~ ^[a-f0-9]{64}$ ]] || exit 64
  printf -v "$1" '%s' "$value"
  export "$1"
}
case "${1:-}" in
  app-db|identity-db)
    secret_line POSTGRES_PASSWORD
    if IFS= read -r -t 2 extra; then exit 64; fi
    exec /usr/local/bin/docker-entrypoint.sh postgres
    ;;
  identity)
    secret_line KC_DB_PASSWORD
    secret_line CANDIDATE_A_PASSWORD
    secret_line CANDIDATE_B_PASSWORD
    if IFS= read -r -t 2 extra; then exit 64; fi
    exec /opt/keycloak/bin/kc.sh start --import-realm --db=postgres --http-enabled=true --proxy-headers=xforwarded
    ;;
  *) exit 64 ;;
esac
