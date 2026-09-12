#!/bin/bash
set -euo pipefail
[[ $# == 0 ]] || exit 64
IFS= read -r -n 65 -t 25 POSTGRES_PASSWORD
[[ "$POSTGRES_PASSWORD" =~ ^[a-f0-9]{64}$ ]] || exit 64
extra=''
if IFS= read -r -n 1 -t 2 extra; then exit 64; else
  result=$?
  [[ $result == 1 && -z "$extra" ]] || exit 64
fi
export POSTGRES_PASSWORD
exec /usr/local/bin/docker-entrypoint.sh postgres
