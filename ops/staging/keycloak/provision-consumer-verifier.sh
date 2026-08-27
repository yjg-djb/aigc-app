#!/usr/bin/env bash
set -Eeuo pipefail
set +x

readonly KEYCLOAK_CONTAINER="${KEYCLOAK_CONTAINER:-ido-app-keycloak-1}"
readonly KEYCLOAK_REALM="ido-staging"
readonly KEYCLOAK_SERVER="http://127.0.0.1:8080/auth"
readonly KCADM="/opt/keycloak/bin/kcadm.sh"
readonly KCADM_CONFIG="/tmp/ido-consumer-verifier-$$.config"
readonly VERIFIER_CLIENT_ID="ido-staging-verifier"
readonly VERIFICATION_ENV_FILE="${STAGING_VERIFIER_ENV_FILE:-/srv/ido/shared/staging-consumer-verification.env}"
readonly BUYER_A_EMAIL="ido-verify-buyer-a@staging.invalid"
readonly BUYER_B_EMAIL="ido-verify-buyer-b@staging.invalid"

case "$VERIFICATION_ENV_FILE" in
  /srv/ido/shared/*) ;;
  *) echo "FAIL verification env file must stay under /srv/ido/shared" >&2; exit 1 ;;
esac

if [[ -e "$VERIFICATION_ENV_FILE" ]]; then
  echo "FAIL verification env already exists; refusing to rotate or overwrite credentials" >&2
  exit 1
fi

docker inspect "$KEYCLOAK_CONTAINER" >/dev/null 2>&1 || {
  echo "FAIL staging Keycloak container is unavailable" >&2
  exit 1
}

tmp_dir="$(mktemp -d)"
created_client_id=""
created_buyer_a_id=""
created_buyer_b_id=""
created_consumer_role="false"
preflight_complete="false"

kc() {
  docker exec "$KEYCLOAK_CONTAINER" "$KCADM" "$@" --config "$KCADM_CONFIG"
}

remove_kcadm_session() {
  docker exec "$KEYCLOAK_CONTAINER" rm -f "$KCADM_CONFIG" >/dev/null 2>&1 || true
  docker exec "$KEYCLOAK_CONTAINER" rm -f \
    /tmp/ido-staging-verifier-client.json \
    /tmp/ido-staging-verifier-audience.json >/dev/null 2>&1 || true
}

cleanup_local() {
  remove_kcadm_session
  rm -rf "$tmp_dir"
}

rollback() {
  local status=$?
  trap - ERR INT TERM
  set +e
  rm -f "$VERIFICATION_ENV_FILE" "$VERIFICATION_ENV_FILE.tmp"
  if [[ "$preflight_complete" == "true" && -z "$created_buyer_b_id" ]]; then
    created_buyer_b_id="$(kc get users -r "$KEYCLOAK_REALM" -q exact=true -q username="$BUYER_B_EMAIL" --fields id 2>/dev/null | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  fi
  if [[ "$preflight_complete" == "true" && -z "$created_buyer_a_id" ]]; then
    created_buyer_a_id="$(kc get users -r "$KEYCLOAK_REALM" -q exact=true -q username="$BUYER_A_EMAIL" --fields id 2>/dev/null | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  fi
  if [[ "$preflight_complete" == "true" && -z "$created_client_id" ]]; then
    created_client_id="$(kc get clients -r "$KEYCLOAK_REALM" -q clientId="$VERIFIER_CLIENT_ID" --fields id 2>/dev/null | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  fi
  if [[ -n "$created_buyer_b_id" ]]; then kc delete "users/$created_buyer_b_id" -r "$KEYCLOAK_REALM" >/dev/null 2>&1; fi
  if [[ -n "$created_buyer_a_id" ]]; then kc delete "users/$created_buyer_a_id" -r "$KEYCLOAK_REALM" >/dev/null 2>&1; fi
  if [[ -n "$created_client_id" ]]; then kc delete "clients/$created_client_id" -r "$KEYCLOAK_REALM" >/dev/null 2>&1; fi
  if [[ "$created_consumer_role" == "true" ]]; then kc delete roles/consumer -r "$KEYCLOAK_REALM" >/dev/null 2>&1; fi
  cleanup_local
  echo "ROLLBACK completed; no verifier credentials were retained" >&2
  exit "$status"
}

trap cleanup_local EXIT
trap rollback ERR INT TERM

docker exec "$KEYCLOAK_CONTAINER" sh -lc '
  set -eu
  k="$1"
  c="$2"
  server="$3"
  user="${KC_BOOTSTRAP_ADMIN_USERNAME:-${KEYCLOAK_ADMIN:-}}"
  password="${KC_BOOTSTRAP_ADMIN_PASSWORD:-${KEYCLOAK_ADMIN_PASSWORD:-}}"
  test -n "$user" && test -n "$password"
  "$k" config credentials --server "$server" --realm master --user "$user" --password "$password" --config "$c" >/dev/null 2>&1
  chmod 600 "$c"
' sh "$KCADM" "$KCADM_CONFIG" "$KEYCLOAK_SERVER"

realm_json="$(kc get "realms/$KEYCLOAK_REALM" --fields realm,enabled)"
grep -Eq '"realm"[[:space:]]*:[[:space:]]*"ido-staging"' <<< "$realm_json"
grep -Eq '"enabled"[[:space:]]*:[[:space:]]*true' <<< "$realm_json"

mobile_json="$(kc get clients -r "$KEYCLOAK_REALM" -q clientId=ido-mobile --fields id,enabled,publicClient,standardFlowEnabled,directAccessGrantsEnabled)"
[[ "$(grep -c '"id"' <<< "$mobile_json" || true)" == "1" ]]
grep -Eq '"enabled"[[:space:]]*:[[:space:]]*true' <<< "$mobile_json"
grep -Eq '"publicClient"[[:space:]]*:[[:space:]]*true' <<< "$mobile_json"
grep -Eq '"standardFlowEnabled"[[:space:]]*:[[:space:]]*true' <<< "$mobile_json"
grep -Eq '"directAccessGrantsEnabled"[[:space:]]*:[[:space:]]*false' <<< "$mobile_json"

existing_client="$(kc get clients -r "$KEYCLOAK_REALM" -q clientId="$VERIFIER_CLIENT_ID" --fields id)"
[[ "$(grep -c '"id"' <<< "$existing_client" || true)" == "0" ]]

for username in "$BUYER_A_EMAIL" "$BUYER_B_EMAIL"; do
  existing_user="$(kc get users -r "$KEYCLOAK_REALM" -q exact=true -q username="$username" --fields id)"
  [[ "$(grep -c '"id"' <<< "$existing_user" || true)" == "0" ]]
done
preflight_complete="true"

if ! kc get roles/consumer -r "$KEYCLOAK_REALM" --fields name >/dev/null 2>&1; then
  created_consumer_role="true"
  kc create roles -r "$KEYCLOAK_REALM" -s name=consumer -s 'description=IDO consumer account' >/dev/null
fi

cat > "$tmp_dir/client.json" <<'JSON'
{
  "clientId": "ido-staging-verifier",
  "name": "IDO Staging Consumer Verifier",
  "description": "Non-browser client restricted to controlled consumer-mobile staging acceptance.",
  "enabled": true,
  "protocol": "openid-connect",
  "publicClient": true,
  "standardFlowEnabled": false,
  "implicitFlowEnabled": false,
  "directAccessGrantsEnabled": true,
  "serviceAccountsEnabled": false,
  "fullScopeAllowed": true,
  "defaultClientScopes": ["acr", "basic", "profile", "roles", "email"],
  "optionalClientScopes": []
}
JSON

cat > "$tmp_dir/audience-mapper.json" <<'JSON'
{
  "name": "ido app api audience",
  "protocol": "openid-connect",
  "protocolMapper": "oidc-audience-mapper",
  "consentRequired": false,
  "config": {
    "included.client.audience": "ido-app-api",
    "access.token.claim": "true",
    "lightweight.claim": "false",
    "introspection.token.claim": "true"
  }
}
JSON

docker cp "$tmp_dir/client.json" "$KEYCLOAK_CONTAINER:/tmp/ido-staging-verifier-client.json" >/dev/null
docker cp "$tmp_dir/audience-mapper.json" "$KEYCLOAK_CONTAINER:/tmp/ido-staging-verifier-audience.json" >/dev/null
kc create clients -r "$KEYCLOAK_REALM" -f /tmp/ido-staging-verifier-client.json >/dev/null
created_client_id="$(kc get clients -r "$KEYCLOAK_REALM" -q clientId="$VERIFIER_CLIENT_ID" --fields id | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
[[ "$created_client_id" =~ ^[0-9a-fA-F-]{36}$ ]]
kc create "clients/$created_client_id/protocol-mappers/models" -r "$KEYCLOAK_REALM" -f /tmp/ido-staging-verifier-audience.json >/dev/null
docker exec "$KEYCLOAK_CONTAINER" rm -f /tmp/ido-staging-verifier-client.json /tmp/ido-staging-verifier-audience.json >/dev/null

create_consumer() {
  local username="$1"
  local display_name="$2"
  local password="$3"
  local output_variable="$4"
  local id
  kc create users -r "$KEYCLOAK_REALM" \
    -s "username=$username" \
    -s "email=$username" \
    -s "firstName=$display_name" \
    -s lastName=Consumer \
    -s enabled=true \
    -s emailVerified=true >/dev/null
  id="$(kc get users -r "$KEYCLOAK_REALM" -q exact=true -q username="$username" --fields id | sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1)"
  [[ "$id" =~ ^[0-9a-fA-F-]{36}$ ]]
  printf -v "$output_variable" '%s' "$id"
  kc set-password -r "$KEYCLOAK_REALM" --username "$username" --new-password "$password" >/dev/null
  kc add-roles -r "$KEYCLOAK_REALM" --uusername "$username" --rolename consumer >/dev/null
}

password_a="$(openssl rand -base64 32 | tr -d '\r\n')"
password_b="$(openssl rand -base64 32 | tr -d '\r\n')"
[[ ${#password_a} -ge 40 && ${#password_b} -ge 40 && "$password_a" != "$password_b" ]]

create_consumer "$BUYER_A_EMAIL" "Verifier Buyer A" "$password_a" created_buyer_a_id
create_consumer "$BUYER_B_EMAIL" "Verifier Buyer B" "$password_b" created_buyer_b_id

rotated_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
umask 077
{
  printf 'APP_RUNTIME_MODE=staging\n'
  printf 'STAGING_API_BASE_URL=https://staging.fcztcx.com/app-api\n'
  printf 'STAGING_OIDC_ISSUER_URL=https://staging.fcztcx.com/auth/realms/ido-staging\n'
  printf 'STAGING_OIDC_VERIFIER_CLIENT_ID=ido-staging-verifier\n'
  printf 'STAGING_VERIFY_SCOPE=consumer-mobile\n'
  printf 'STAGING_VERIFY_WRITES=false\n'
  printf 'STAGING_SECRET_ROTATED_AT=%s\n' "$rotated_at"
  printf 'STAGING_BUYER_A_EMAIL=%s\n' "$BUYER_A_EMAIL"
  printf 'STAGING_BUYER_A_PASSWORD=%s\n' "$password_a"
  printf 'STAGING_BUYER_B_EMAIL=%s\n' "$BUYER_B_EMAIL"
  printf 'STAGING_BUYER_B_PASSWORD=%s\n' "$password_b"
} > "$VERIFICATION_ENV_FILE.tmp"
chmod 600 "$VERIFICATION_ENV_FILE.tmp"
mv "$VERIFICATION_ENV_FILE.tmp" "$VERIFICATION_ENV_FILE"

password_a=""
password_b=""
trap - ERR INT TERM

echo "=== STAGING CONSUMER VERIFIER PROVISIONED ==="
echo "realm=ido-staging"
echo "client=ido-staging-verifier"
echo "consumer_role=present"
echo "buyer_accounts=2"
echo "credential_file=$VERIFICATION_ENV_FILE"
echo "credential_mode=$(stat -c '%a' "$VERIFICATION_ENV_FILE")"
echo "user_business_writes=false"
echo "payment=unchanged"
echo "push=unchanged"
echo "real_user_ai=unchanged_and_closed"
echo "No passwords, tokens, or existing user details were printed."
