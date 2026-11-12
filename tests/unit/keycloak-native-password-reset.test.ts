// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createKeycloakNativeAccounts } from "../../server/integrations/keycloak-native-accounts.ts";

const PHONE = "+8613800138000";
const USER = { id: "verified-owner", username: PHONE, enabled: true,
  attributes: { phone_number: [PHONE], phone_number_verified: ["true"] } };
const PASSWORD = "synthetic-password2026";
function fixture(options: { holders?: unknown[]; user?: typeof USER | null; reset?: number | Error; logout?: number | Error } = {}) {
  const calls: { method: string; path: string; body: string | null }[] = [];
  const transport = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ method: init.method ?? "GET", path: url.pathname + url.search, body: init.body ? String(init.body) : null });
    if (url.pathname.endsWith("/token")) return Response.json({ access_token: "synthetic-service-token" });
    if (url.searchParams.has("username")) return Response.json(options.user === null ? [] : [options.user ?? USER]);
    if (url.searchParams.has("q")) return Response.json(options.holders ?? [USER]);
    const result = url.pathname.endsWith("/reset-password") ? options.reset ?? 204
      : url.pathname.endsWith("/logout") ? options.logout ?? 204 : 500;
    if (result instanceof Error) throw result;
    return new Response(null, { status: result });
  }) as typeof fetch;
  const accounts = createKeycloakNativeAccounts({ baseUrl: "https://identity.synthetic.invalid", realm: "ido-consumer",
    clientId: "accounts", clientSecret: "synthetic-secret-".repeat(3), transport });
  return { calls, reset: () => accounts.resetPassword({ phone: PHONE, password: PASSWORD }),
    writes: () => calls.filter(call => call.method !== "GET" && !call.path.endsWith("/token")) };
}

describe("SMS password reset security completion", () => {
  it("sets a password for the verified owner, revokes only that owner's old sessions, then confirms completion", async () => {
    // SMS first-login has no password credential; only verified phone ownership is required here.
    const f = fixture();
    expect(await f.reset()).toBe("reset");
    expect(f.writes()).toEqual([
      { method: "PUT", path: "/admin/realms/ido-consumer/users/verified-owner/reset-password",
        body: JSON.stringify({ type: "password", value: PASSWORD, temporary: false }) },
      { method: "POST", path: "/admin/realms/ido-consumer/users/verified-owner/logout", body: null },
    ]);
    expect(new URL("https://identity.synthetic.invalid" + f.calls[2]!.path).searchParams.get("q")).toBe(`phone_number:${PHONE}`);
  });
  it.each([
    [], [USER, { ...USER, id: "another-owner" }], [{ ...USER, id: "another-owner" }],
    [{ ...USER, attributes: { phone_number: [PHONE], phone_number_verified: ["false"] } }],
  ].map(holders => ({ holders })))("refuses an absent, ambiguous or inconsistent phone binding before any password write", async ({ holders }) => {
    const f = fixture({ holders });
    await expect(f.reset()).rejects.toThrow("NATIVE_ACCOUNTS_CONFLICT");
    expect(f.writes()).toEqual([]);
  });
  it("does not create an account for an unregistered phone", async () => {
    const f = fixture({ user: null });
    expect(await f.reset()).toBe("unregistered"); expect(f.writes()).toEqual([]);
  });
  it("does not revoke sessions on a definitive password-policy rejection", async () => {
    const f = fixture({ reset: 400 });
    expect(await f.reset()).toBe("policy"); expect(f.writes()).toHaveLength(1);
  });
  it.each([500, new Error("synthetic connection closed after write")])("reports an unknown credential-write outcome without assuming success or issuing logout", async reset => {
    const f = fixture({ reset });
    expect(await f.reset()).toBe("outcome_unknown"); expect(f.writes()).toHaveLength(1);
  });
  it.each([403, 500, new Error("synthetic logout timeout")])("reports a changed password with unconfirmed revocation", async logout => {
    const f = fixture({ logout });
    expect(await f.reset()).toBe("confirmation_required");
    expect(f.writes().map(call => call.method)).toEqual(["PUT", "POST"]);
  });
});
