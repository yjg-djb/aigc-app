// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createKeycloakNativeAccounts } from "../../server/integrations/keycloak-native-accounts.ts";

const PHONE = "+8617570010408";
type User = { id: string; username: string; enabled: boolean; attributes?: Record<string, string[]> };

/** A tiny in-memory Keycloak admin API: token, exact username lookup, attribute query, user PUT/POST. */
function keycloak(users: User[]) {
  const writes: { method: string; url: string; body?: unknown }[] = [];
  const transport = (async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET", parsed = new URL(url);
    if (parsed.pathname.endsWith("/protocol/openid-connect/token")) return Response.json({ access_token: "t" });
    if (method === "GET" && parsed.searchParams.has("username")) return Response.json(users.filter(u => u.username === parsed.searchParams.get("username")));
    if (method === "GET" && parsed.searchParams.has("q")) {
      const [key, value] = parsed.searchParams.get("q")!.split(":");
      return Response.json(users.filter(u => JSON.stringify(u.attributes?.[key!]) === JSON.stringify([value])));
    }
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    writes.push({ method, url, body });
    if (method === "PUT" && parsed.pathname.endsWith("/reset-password")) return new Response(null, { status: 204 });
    if (method === "POST" && parsed.pathname.endsWith("/logout")) return new Response(null, { status: 204 });
    if (method === "PUT") { const id = decodeURIComponent(parsed.pathname.split("/").pop()!); const i = users.findIndex(u => u.id === id); users[i] = body; return new Response(null, { status: 204 }); }
    if (method === "POST") { users.push({ ...body, id: "new" }); return new Response(null, { status: 201 }); }
    return new Response(null, { status: 500 });
  }) as typeof fetch;
  return { users, writes, accounts: createKeycloakNativeAccounts({ baseUrl: "https://auth.synthetic.invalid", realm: "consumer", clientId: "accounts", clientSecret: "s".repeat(32), transport }) };
}

describe("SMS-verified phone and accounts from the phone-as-username form", () => {
  it("binds the verified phone to the legacy account named after it, keeping its other attributes, once", async () => {
    const k = keycloak([{ id: "legacy", username: PHONE, enabled: true, attributes: { locale: ["zh-CN"] } }]);
    await k.accounts.registerVerifiedPhone({ phone: PHONE, policyVersion: "2026-10-29" });
    expect(k.writes).toHaveLength(1);
    expect(k.writes[0]!.method).toBe("PUT");
    expect(k.users[0]!.id).toBe("legacy");
    expect(k.users[0]!.attributes).toMatchObject({ locale: ["zh-CN"], phone_number: [PHONE], phone_number_verified: ["true"] });
    await k.accounts.registerVerifiedPhone({ phone: PHONE, policyVersion: "2026-10-29" });  // Already bound: no write.
    expect(k.writes).toHaveLength(1);
  });
  it("lets password reset bind the legacy account too", async () => {
    const k = keycloak([{ id: "legacy", username: PHONE, enabled: true }]);
    k.writes.length = 0;
    const transportResult = await k.accounts.resetPassword({ phone: PHONE, password: "newpass2026" });
    expect(k.users[0]!.attributes).toMatchObject({ phone_number: [PHONE], phone_number_verified: ["true"] });
    expect(transportResult).toBe("reset");
    expect(k.writes.map(write => new URL(write.url).pathname.split("/").pop())).toEqual(["legacy", "reset-password", "logout"]);
  });
  it("refuses disabled accounts, a different stored phone, or a phone another account already holds", async () => {
    for (const users of [
      [{ id: "legacy", username: PHONE, enabled: false }],
      [{ id: "legacy", username: PHONE, enabled: true, attributes: { phone_number: ["+8613800000000"] } }],
      [{ id: "legacy", username: PHONE, enabled: true }, { id: "other", username: "someone", enabled: true, attributes: { phone_number: [PHONE] } }],
    ] as User[][]) {
      const k = keycloak(users);
      await expect(k.accounts.registerVerifiedPhone({ phone: PHONE, policyVersion: "2026-10-29" })).rejects.toThrow("NATIVE_ACCOUNTS_CONFLICT");
      expect(k.writes).toEqual([]);
    }
  });
  it("still creates a new bound account for an unregistered phone", async () => {
    const k = keycloak([]);
    await k.accounts.registerVerifiedPhone({ phone: PHONE, policyVersion: "2026-10-29" });
    expect(k.writes.map(w => w.method)).toEqual(["POST"]);
    expect(k.users[0]).toMatchObject({ username: PHONE, attributes: { phone_number: [PHONE], phone_number_verified: ["true"] } });
  });
});
