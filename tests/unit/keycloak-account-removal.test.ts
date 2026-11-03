// @vitest-environment node
import { describe, expect, it } from "vitest";
import { createKeycloakAccountRemoval } from "../../server/integrations/keycloak-native-accounts.ts";

const SUBJECT = "0f8fad5b-d9cb-469f-a165-70867728950e";
function removal(status: number, calls: { url: string; method: string; auth?: string | null }[] = []) {
  const transport = (async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), auth: new Headers(init.headers).get("authorization") });
    if (url.endsWith("/protocol/openid-connect/token")) return new Response(JSON.stringify({ access_token: "service-token" }), { status: 200 });
    return new Response(null, { status });
  }) as typeof fetch;
  return { calls, remove: createKeycloakAccountRemoval({ baseUrl: "https://auth.synthetic.invalid", realm: "consumer", clientId: "accounts", clientSecret: "s".repeat(32), transport }) };
}

describe("consumer login removal for account deletion", () => {
  it("deletes the exact user with a service token and treats an absent user as done", async () => {
    const { calls, remove } = removal(204);
    await expect(remove.removeUser(SUBJECT)).resolves.toBe("removed");
    expect(calls[1]).toEqual({ url: `https://auth.synthetic.invalid/admin/realms/consumer/users/${SUBJECT}`, method: "DELETE", auth: "Bearer service-token" });
    await expect(removal(404).remove.removeUser(SUBJECT)).resolves.toBe("absent");
  });
  it("never reports success for any other answer, and refuses malformed subjects before any request", async () => {
    for (const status of [401, 403, 409, 500]) await expect(removal(status).remove.removeUser(SUBJECT)).rejects.toThrow("NATIVE_ACCOUNTS_REMOVE_UNCONFIRMED");
    const { calls, remove } = removal(204);
    for (const subject of ["", "../users", SUBJECT.toUpperCase(), `${SUBJECT}/x`]) await expect(remove.removeUser(subject)).rejects.toThrow("NATIVE_ACCOUNTS_INPUT_INVALID");
    expect(calls).toEqual([]);
  });
  it("accepts the public HTTPS base or the internal identity service, nothing else over plain HTTP", () => {
    const make = (baseUrl: string) => () => createKeycloakAccountRemoval({ baseUrl, realm: "consumer", clientId: "a", clientSecret: "s".repeat(32) });
    expect(make("http://identity:8080/mobile-candidate/auth")).not.toThrow();
    expect(make("https://auth.synthetic.invalid/mobile-candidate/auth")).not.toThrow();
    for (const bad of ["http://127.0.0.1:8080", "http://identity.example.com", "http://user:pw@identity:8080", "http://identity:8080/?x=1", "ftp://identity"])
      expect(make(bad), bad).toThrow("NATIVE_ACCOUNTS_URL_INVALID");
  });
  it("refuses the store, platform and master realms", () => {
    for (const realm of ["master", "ido-store", "ido-platform"]) expect(() => createKeycloakAccountRemoval({ baseUrl: "https://auth.synthetic.invalid", realm, clientId: "a", clientSecret: "s".repeat(32) })).toThrow();
  });
});
