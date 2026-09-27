#!/usr/bin/env bash
# Upload this file and the adjacent .sql file to the same directory; run with bash.
# No restart, new generation, payment mutation, schema write or deployment.
set -euo pipefail
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
SQL="$SCRIPT_DIR/native-creation-display-v1-server-timings.sql"
test -f "$SQL"
sudo docker exec -i ido-mobile-candidate-v1-34bcd68236c945dcaa6c181b1d505867-app-db \
  sh -c 'exec psql -X -qAt --no-password -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}"' < "$SQL"
