import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createMobileNativeAuthRuntime, loadMobileNativeAuthConfiguration } from "../../server/candidates/mobile-native-auth-runtime.ts";

const connection = process.env.TEST_DATABASE_URL;
const ISSUER = "https://identity.example/realms/ido-candidate-synthetic";

describe.skipIf(!connection).sequential("in-app sign-in runtime on PostgreSQL", () => {
  let database: ReturnType<typeof createPostgresDatabase>, server: Server, base: string, directory: string;
  const sent: { phone: string; code: string }[] = [], upstream: URLSearchParams[] = [];
  const send = (response: ServerResponse, status: number, payload: unknown) => { response.writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(payload)); };
  const configuration = (sms: boolean) => ({
    gatewayClientId: "ido-native-gateway", gatewaySecret: randomBytes(32).toString("base64url"), mobileClientId: "ido-mobile",
    accountsClientId: "ido-native-accounts", accountsSecret: randomBytes(32).toString("base64url"), quotaSecret: randomBytes(32).toString("base64"),
    policy: { version: "2026-10", termsUrl: "https://example.invalid/terms", privacyUrl: "https://example.invalid/privacy" },
    sms: sms ? { keyId: "LTAIsynthetic01", secret: randomBytes(20).toString("hex"), signName: "IDO", templateCode: "SMS_123456", pepper: randomBytes(32).toString("base64") } : null,
  });
  const file = (value: unknown) => { const path = join(directory, `${randomBytes(4).toString("hex")}.json`); writeFileSync(path, JSON.stringify(value)); return path; };
  const fetchFake = async (url: string | URL | Request, init?: RequestInit) => {
    upstream.push(new URLSearchParams(String(init?.body ?? "")));
    return new Response(JSON.stringify({ authorization_code: "synthetic-code" }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  };
  const post = async (path: string, fields: Record<string, string>, address = "203.0.113.7") => {
    const response = await fetch(`${base}/api/mobile-auth/${path}`, { method: "POST", body: new URLSearchParams(fields),
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Forwarded-For": address } });
    return { status: response.status, body: await response.json() as Record<string, unknown> };
  };
  const device = { client_id: "ido-mobile", sms_binding: "H".repeat(43) };
  const pkce = { ...device, code_challenge: "D".repeat(43), code_challenge_method: "S256" };

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "ido-native-auth-"));
    database = createPostgresDatabase({ connectionString: connection! });
    await database.query(readFileSync("ops/mobile-candidate/mobile-phone-auth.sql", "utf8"));
    await database.query(readFileSync("ops/mobile-candidate/mobile-native-login-quota.sql", "utf8"));
    const loaded = loadMobileNativeAuthConfiguration({ MOBILE_NATIVE_AUTH_CONFIG_PATH: file(configuration(true)) })!;
    const runtime = await createMobileNativeAuthRuntime({ configuration: loaded, database, issuer: ISSUER, trustedProxyHops: 1, send,
      delivery: { sendVerificationCode: async input => { sent.push(input); } }, fetch: fetchFake as typeof fetch });
    server = createServer((req, res) => {
      void runtime.dispatch({ req, res, url: new URL(req.url!, "http://local") }).then(handled => { if (!handled) send(res, 404, { message: "接口不存在" }); });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    server?.closeAllConnections(); await new Promise(resolve => server?.close(resolve));
    await database?.close(); rmSync(directory, { recursive: true, force: true });
  });

  it("reports availability and the consent policy, and leaves other paths alone", async () => {
    const availability = await (await fetch(`${base}/api/mobile-auth/availability`)).json();
    expect(availability).toEqual({ password: true, sms: true, policy: { version: "2026-10", termsUrl: "https://example.invalid/terms", privacyUrl: "https://example.invalid/privacy" } });
    expect((await fetch(`${base}/api/account`)).status).toBe(404);
  });

  it("sends a code, stores only its digest, rate-limits per phone and signs in with it", async () => {
    const first = await post("sms", { ...device, login_hint: "+8613800138030", purpose: "login" });
    expect(first.status).toBe(200);
    expect(sent.at(-1)!.phone).toBe("+8613800138030");
    const stored = await database.query<{ digest: string; phone: string }>("SELECT digest, phone FROM mobile_auth.sms_challenges WHERE id=$1", [first.body.sms_challenge]);
    expect(stored.rows[0]!.phone).toBe("+8613800138030"); expect(stored.rows[0]!.digest).not.toContain(sent.at(-1)!.code);
    expect((await post("sms", { ...device, login_hint: "+8613800138030", purpose: "login" })).status).toBe(429);  // One per phone per minute.
    const login = await post("challenge", { ...pkce, response_type: "code", login_hint: "+8613800138030", sms_challenge: String(first.body.sms_challenge), sms_code: sent.at(-1)!.code });
    expect(login).toEqual({ status: 200, body: { authorization_code: "synthetic-code" } });
    expect(upstream.at(-1)!.get("proof")).toBe("sms"); expect(upstream.at(-1)!.get("client_id")).toBe("ido-native-gateway");
    expect((await database.query("SELECT 1 FROM mobile_auth.sms_challenges WHERE id=$1", [first.body.sms_challenge])).rows).toHaveLength(0);
    // Login quotas are keyed by HMAC; no phone or address is stored in clear.
    const keys = await database.query<{ quota_key: string }>("SELECT quota_key FROM mobile_auth.native_login_reservations UNION ALL SELECT quota_key FROM mobile_auth.sms_send_reservations");
    expect(keys.rows.length).toBeGreaterThan(0);
    expect(keys.rows.every(row => /^[0-9a-f]{64}$/u.test(row.quota_key) && !row.quota_key.includes("13800138030"))).toBe(true);
  });

  it("refuses to start without the real client address, its tables, or a config outside the checkout", async () => {
    const loaded = loadMobileNativeAuthConfiguration({ MOBILE_NATIVE_AUTH_CONFIG_PATH: file(configuration(false)) })!;
    expect(loaded.sms).toBeNull();
    await expect(createMobileNativeAuthRuntime({ configuration: loaded, database, issuer: ISSUER, trustedProxyHops: 0, send }))
      .rejects.toMatchObject({ code: "MOBILE_NATIVE_AUTH_CLIENT_ADDRESS_REQUIRED" });
    const missing = { query: async (sql: string) => { if (sql.includes("mobile_auth.")) throw Error("relation does not exist"); return { rows: [] }; } };
    await expect(createMobileNativeAuthRuntime({ configuration: loaded, database: missing as never, issuer: ISSUER, trustedProxyHops: 1, send })).rejects.toThrow();
    const inside = join(process.cwd(), ".claude-tmp", `native-auth-${randomBytes(4).toString("hex")}.json`);
    writeFileSync(inside, JSON.stringify(configuration(false)));
    try { expect(() => loadMobileNativeAuthConfiguration({ MOBILE_NATIVE_AUTH_CONFIG_PATH: inside })).toThrow(); } finally { rmSync(inside); }
    expect(() => loadMobileNativeAuthConfiguration({ MOBILE_NATIVE_AUTH_CONFIG_PATH: file({ ...configuration(false), extra: 1 }) })).toThrow();
    expect(loadMobileNativeAuthConfiguration({})).toBeNull();
  });
});
