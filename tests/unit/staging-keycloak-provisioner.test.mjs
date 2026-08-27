import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const script = readFileSync(path.join(root, "ops/staging/keycloak/provision-consumer-verifier.sh"), "utf8");

describe("staging consumer verifier provisioning policy", () => {
  it("pins the operation to the staging realm and minimum consumer identities", () => {
    expect(script).toContain('readonly KEYCLOAK_REALM="ido-staging"');
    expect(script).toContain('readonly VERIFIER_CLIENT_ID="ido-staging-verifier"');
    expect(script).toContain('readonly BUYER_A_EMAIL="ido-verify-buyer-a@staging.invalid"');
    expect(script).toContain('readonly BUYER_B_EMAIL="ido-verify-buyer-b@staging.invalid"');
    expect(script).not.toContain("ido-verify-merchant@");
    expect(script).not.toContain("ido-verify-admin@");
  });

  it("keeps the verifier credential file private and all deferred capabilities closed", () => {
    expect(script).toContain("STAGING_VERIFY_SCOPE=consumer-mobile");
    expect(script).toContain("STAGING_VERIFY_WRITES=false");
    expect(script).toContain('"included.client.audience": "ido-app-api"');
    expect(script).toContain('chmod 600 "$VERIFICATION_ENV_FILE.tmp"');
    expect(script).toContain("real_user_ai=unchanged_and_closed");
    expect(script).not.toMatch(/AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED=true/u);
  });

  it("uses the deployed Keycloak CLI password and role flags", () => {
    expect(script).toContain('set-password -r "$KEYCLOAK_REALM" --username "$username" --new-password "$password"');
    expect(script).toContain('add-roles -r "$KEYCLOAK_REALM" --uusername "$username" --rolename consumer');
    expect(script).not.toContain("--temporary=false");
    expect(script).not.toMatch(/set-password[^\n]*--uid(?:\s|=)/u);
  });

  it("refuses overwrite and has an explicit partial-run rollback", () => {
    expect(script).toContain("refusing to rotate or overwrite credentials");
    expect(script).toContain("rollback()");
    expect(script).toContain('kc delete "users/$created_buyer_a_id"');
    expect(script).toContain('kc delete "clients/$created_client_id"');
    expect(script).toContain("ROLLBACK completed");
  });
});
