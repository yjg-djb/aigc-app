// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createMobileCandidatePackage } from "../../scripts/mobile-candidate-package.ts";
import { createTlsCandidatePackage } from "../../scripts/mobile-candidate-tls-policy.ts";
import { candidateAdminCallback, createCandidateAdminRealmExtension } from "../../scripts/mobile-candidate-admin-identity.ts";

const id = "1".repeat(32), origin = "https://127.0.0.1:35443";
const password = "abcdef0123456789".repeat(4);
const baseRealm = () => createTlsCandidatePackage(id, origin).realm;
const make = () => createCandidateAdminRealmExtension({ password })(baseRealm(), { id, origin });

describe("candidate administrator realm extension", () => {
  it("preserves the exact consumer users/client without mutating the base", () => {
    const base = baseRealm(), before = JSON.stringify(base);
    const result = createCandidateAdminRealmExtension({ password })(base, { id, origin });
    expect(JSON.stringify(base)).toBe(before);
    expect(result.realm.users.slice(0, 2)).toEqual(base.users);
    expect(result.realm.clients[0]).toEqual(base.clients[0]);
    expect(result.realm.requiredActions[0].defaultAction).toBe(false);
    expect(result.realm.sslRequired).toBe("all");
  });
  it("limits new identity privileges to the application admin role and a random UUID subject", () => {
    const one = make(), two = make(), admin = one.realm.users[2];
    expect(one.admin.subject).toMatch(/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/u);
    expect(two.admin.subject).not.toBe(one.admin.subject);
    expect(admin).toMatchObject({ id: one.admin.subject, username: one.admin.username, realmRoles: ["admin"], requiredActions: ["CONFIGURE_TOTP"] });
    expect(admin).not.toHaveProperty("clientRoles");
    expect(JSON.stringify(one.realm)).not.toContain("realm-management");
    expect(one.realm.scopeMappings).toEqual([{ client: one.admin.clientId, roles: ["admin"] }]);
  });
  it("keeps password material only in the in-memory frame", () => {
    const value = make();
    expect(JSON.stringify(value.realm)).not.toContain(password);
    expect(value.realm.users[2].credentials).toEqual([{ type: "password", temporary: false, value: "${CANDIDATE_ADMIN_PASSWORD}" }]);
    expect(value.identityEnvironment).toEqual({ CANDIDATE_ADMIN_PASSWORD: password });
    expect(value.admin.password).toBe(password);
    const generated = createCandidateAdminRealmExtension()(baseRealm(), { id, origin });
    expect(generated.admin.password).toMatch(/^[a-f0-9]{64}$/u);
    expect(JSON.stringify(generated.realm)).not.toContain(generated.admin.password);
  });
  it("uses the existing password-LoA1 and REQUIRED OTP-LoA2 executions", () => {
    const reference = JSON.parse(readFileSync("ops/local/keycloak/ido-realm.json", "utf8"));
    const actual = make().realm;
    expect(actual.browserFlow).toBe(reference.browserFlow);
    expect(actual.authenticatorConfig).toEqual(reference.authenticatorConfig);
    expect(actual.authenticationFlows).toEqual(reference.authenticationFlows.map(({ description: _description, ...flow }: Record<string, unknown>) => flow));
    expect(actual).toMatchObject({ otpPolicyType: "totp", otpPolicyAlgorithm: "HmacSHA256", otpPolicyDigits: 6, otpPolicyPeriod: 30 });
  });
  it("requires exact callback, PKCE and ACR2 while rejecting password/implicit/service grants", () => {
    const value = make(), client = value.realm.clients[1];
    expect(client).toMatchObject({ publicClient: true, standardFlowEnabled: true, implicitFlowEnabled: false,
      directAccessGrantsEnabled: false, serviceAccountsEnabled: false, fullScopeAllowed: false,
      redirectUris: [`${origin}/mobile-candidate/admin/callback`], attributes: { "pkce.code.challenge.method": "S256", "minimum.acr.value": "2" } });
    expect(client.protocolMappers.map(m => m.protocolMapper)).toEqual(["oidc-audience-mapper", "oidc-acr-mapper", "oidc-usermodel-realm-role-mapper"]);
    expect(client.protocolMappers[0].config).toMatchObject({ "included.custom.audience": "ido-app-api" });
    expect(JSON.stringify(client)).not.toMatch(/hardcoded|"aal"|"amr"/u);
  });
  it.each(["https://example.com", "https://127.0.0.1:35443/", "https://127.0.0.1:35443?x=1", "https://x@127.0.0.1:35443", "http://localhost:35443", "https://127.0.0.1:65536", "http://127.0.0.1:80", "http://127.0.0.1:35443"])("rejects noncanonical or external origin %s", value => {
    expect(() => candidateAdminCallback(value)).toThrow("CANDIDATE_ADMIN_ORIGIN_INVALID");
  });
  it("rejects any non-owned base rather than inheriting unexpected composites or privileges", () => {
    const base = baseRealm();
    base.roles.realm.push({ name: "unexpected" });
    expect(() => createCandidateAdminRealmExtension()(base, { id, origin })).toThrow("CANDIDATE_ADMIN_BASE_REALM_REJECTED");
  });
  it("rejects the non-TLS baseline and any weakening of the exact TLS baseline", () => {
    expect(() => createCandidateAdminRealmExtension()(createMobileCandidatePackage(id).realm, { id, origin })).toThrow("CANDIDATE_ADMIN_BASE_REALM_REJECTED");
    const modified = baseRealm(); modified.sslRequired = "external";
    expect(() => createCandidateAdminRealmExtension()(modified, { id, origin })).toThrow("CANDIDATE_ADMIN_BASE_REALM_REJECTED");
  });
  it.each(["short", "has\nnewline-padding-123456789", "${CANDIDATE_BAD_PASSWORD}-123456", "A".repeat(64), "a".repeat(63), "a".repeat(65), "g".repeat(64)])("rejects invalid in-process password", bad => {
    expect(() => createCandidateAdminRealmExtension({ password: bad })(baseRealm(), { id, origin })).toThrow("CANDIDATE_ADMIN_PASSWORD_INVALID");
  });
});
