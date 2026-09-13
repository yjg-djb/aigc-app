import { generateKeyPairSync, sign } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { identityConfiguration } from "../../src/app/services/identityConfiguration";
import { authenticateManagementIdentity, createManagementIdentityProvider, requiresManagementIdentity } from "../../server/engines/management-identity.ts";

const browser = {
  VITE_OIDC_URL: "https://login.example.test", VITE_OIDC_REALM: "ido", VITE_OIDC_CLIENT_ID: "ido-web",
  VITE_MANAGEMENT_OIDC_URL: "https://login.example.test", VITE_MANAGEMENT_OIDC_REALM: "ido", VITE_MANAGEMENT_OIDC_CLIENT_ID: "ido-management",
};
const environment = {
  OIDC_AUDIENCE: "ido-web", MANAGEMENT_OIDC_ISSUER_URL: "https://login.example.test/realms/ido",
  MANAGEMENT_OIDC_AUDIENCE: "ido-management-api", MANAGEMENT_OIDC_CLIENT_ID: "ido-management",
};
afterEach(() => vi.unstubAllGlobals());

describe("independent management login", () => {
  it.each(["/manage", "/manage/store/profile", "/manage/platform/users"])("selects the dedicated client at %s", path => {
    expect(identityConfiguration(browser, path)).toEqual({ management: true, configuration: {
      url: browser.VITE_MANAGEMENT_OIDC_URL, realm: "ido", clientId: "ido-management",
    } });
  });
  it.each(["/", "/manage-other", "/account"])("preserves APP configuration at %s", path => {
    expect(identityConfiguration(browser, path)).toMatchObject({ management: false, configuration: { clientId: "ido-web" } });
  });
  it("does not fall back to APP login for incomplete or shared configuration", () => {
    for (const key of ["VITE_MANAGEMENT_OIDC_URL", "VITE_MANAGEMENT_OIDC_REALM", "VITE_MANAGEMENT_OIDC_CLIENT_ID"]) {
      expect(identityConfiguration({ ...browser, [key]: "" }, "/manage/store").configuration).toBeNull();
    }
    expect(identityConfiguration({ ...browser, VITE_MANAGEMENT_OIDC_CLIENT_ID: "ido-web" }, "/manage").configuration).toBeNull();
  });
  it("requires management verification for platform routes even without a client scope header", () => {
    expect(requiresManagementIdentity("/api/admin/users?query=abc", undefined)).toBe(true);
    expect(requiresManagementIdentity("/api/admin", "app")).toBe(true);
    expect(requiresManagementIdentity("/api/merchant/store", "management")).toBe(true);
    expect(requiresManagementIdentity("/api/merchant/store", undefined)).toBe(false);
    expect(requiresManagementIdentity("/api/admin-like", undefined)).toBe(false);
  });
  it("fails closed with missing config and refuses partial or APP-shared audience/client", async () => {
    expect(createManagementIdentityProvider({})).toBeNull();
    await expect(authenticateManagementIdentity(null, "Bearer app-token")).rejects.toMatchObject({ statusCode: 503, code: "MANAGEMENT_IDENTITY_NOT_CONFIGURED" });
    expect(() => createManagementIdentityProvider({ MANAGEMENT_OIDC_JWKS_URL: "https://login.example.test/keys" })).toThrow();
    expect(() => createManagementIdentityProvider({ ...environment, MANAGEMENT_OIDC_AUDIENCE: "ido-web" })).toThrow();
    expect(() => createManagementIdentityProvider({ ...environment, MANAGEMENT_OIDC_CLIENT_ID: "ido-web" })).toThrow();
  });
  it("verifies real JWT signatures and rejects APP tokens even with an admin role or management audience", async () => {
    const keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const jwk = { ...keys.publicKey.export({ format: "jwk" }), kid: "management-key", alg: "ES256", use: "sig" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ keys: [jwk] }))));
    const provider = createManagementIdentityProvider(environment);
    const token = (overrides: Record<string, unknown>) => {
      const claims = { sub: "11111111-1111-4111-8111-111111111111", iss: environment.MANAGEMENT_OIDC_ISSUER_URL,
        aud: environment.MANAGEMENT_OIDC_AUDIENCE, azp: environment.MANAGEMENT_OIDC_CLIENT_ID,
        exp: Math.floor(Date.now() / 1000) + 600, realm_access: { roles: ["admin"] }, ...overrides };
      const input = [ { alg: "ES256", kid: jwk.kid }, claims ].map(value => Buffer.from(JSON.stringify(value)).toString("base64url")).join(".");
      return `Bearer ${input}.${sign("sha256", Buffer.from(input), { key: keys.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
    };
    await expect(authenticateManagementIdentity(provider, token({}))).resolves.toMatchObject({ role: "admin", accountId: "11111111-1111-4111-8111-111111111111" });
    for (const claims of [ { aud: "ido-web" }, { azp: "ido-web" }, { azp: undefined }, { azp: ["ido-management"] },
      { iss: "https://other.example.test" }, { exp: 1 }, { aud: ["ido-management-api", "ido-web"], azp: "ido-web" } ]) {
      await expect(authenticateManagementIdentity(provider, token(claims))).rejects.toMatchObject({ statusCode: 401 });
    }
  });
});
