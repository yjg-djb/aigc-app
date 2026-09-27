#!/bin/sh
# Offline API image preparation only. No service switch, schema write or mobile build.
set -eu
cd /home/ecs-user

archive=native-admission-source-7fe4a77f5535.tar.gz
target=native-admission-api-7fe4a77f5535
printf '%s  %s\n' \
  'fe56df6807f7ac7873b5804983de356075aba7db7bf49a7968a9358375f53ea8' \
  "$archive" | sha256sum -c -

if [ -e "$target" ] || [ -L "$target" ]; then
  printf '%s\n' 'PREPARATION_DIRECTORY_EXISTS: preserve the existing result; do not repeat the build.' >&2
  exit 1
fi
mkdir -m 700 "$target"
mkdir -m 700 "$target/source"
tar -xzf "$archive" -C "$target/source"

printf '%s\n' 'Building and verifying the API image locally. The running service remains unchanged.'
sudo python3 -I -B "$target/source/offline-build.py" api \
  --delivery-sha256 2e37961166fa2214a3051372a619ee293e51d539133f24471077223414f5d264
