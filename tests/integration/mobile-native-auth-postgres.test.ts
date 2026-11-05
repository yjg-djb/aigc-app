// @vitest-environment node
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createMobileNativeAuthRuntime, loadMobileNativeAuthConfiguration } from "../../server/candidates/mobile-native-auth-runtime.ts";

import { pruneMobileAuthRecords, MOBILE_AUTH_RETENTION_LOCK } from "../../server/storage/postgres/mobile-auth-retention.ts";
import { createPostgresMobileSmsChallengeStore } from "../../server/storage/postgres/mobile-sms-challenge-store.ts";
import { createPostgresNativeLoginQuota } from "../../server/storage/postgres/mobile-native-quota.ts";
import { createMobileSmsChallengeService } from "../../server/auth/mobileSmsChallenge.ts";

const connection = process.env.TEST_DATABASE_URL;
const ISSUER = "https://identity.example/realms/ido-candidate-synthetic";

describe.skipIf(!connection).sequential("in-app sign-in runtime on PostgreSQL", () => {
  let database: ReturnType<typeof createPostgresDatabase>, server: Server, base: string, directory: string;
  let runtime: Awaited<ReturnType<typeof createMobileNativeAuthRuntime>>;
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
    runtime = await createMobileNativeAuthRuntime({ configuration: loaded, database, issuer: ISSUER, trustedProxyHops: 1, send, reportRetention: () => {}, reportDeletion: () => {},
      delivery: { sendVerificationCode: async input => { sent.push(input); } }, fetch: fetchFake as typeof fetch });
    server = createServer((req, res) => {
      void runtime.dispatch({ req, res, url: new URL(req.url!, "http://local") }).then(handled => { if (!handled) send(res, 404, { message: "接口不存在" }); });
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  afterAll(async () => {
    server?.closeAllConnections(); await new Promise(resolve => server?.close(resolve));
    await runtime?.stop();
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
    await expect(createMobileNativeAuthRuntime({ configuration: loaded, database, issuer: ISSUER, trustedProxyHops: 0, send, reportRetention: () => {}, reportDeletion: () => {} }))
      .rejects.toMatchObject({ code: "MOBILE_NATIVE_AUTH_CLIENT_ADDRESS_REQUIRED" });
    const missing = { query: async (sql: string) => { if (sql.includes("mobile_auth.")) throw Error("relation does not exist"); return { rows: [] }; } };
    await expect(createMobileNativeAuthRuntime({ configuration: loaded, database: missing as never, issuer: ISSUER, trustedProxyHops: 1, send, reportRetention: () => {}, reportDeletion: () => {} })).rejects.toThrow();
    const inside = join(process.cwd(), ".claude-tmp", `native-auth-${randomBytes(4).toString("hex")}.json`);
    writeFileSync(inside, JSON.stringify(configuration(false)));
    try { expect(() => loadMobileNativeAuthConfiguration({ MOBILE_NATIVE_AUTH_CONFIG_PATH: inside })).toThrow(); } finally { rmSync(inside); }
    expect(() => loadMobileNativeAuthConfiguration({ MOBILE_NATIVE_AUTH_CONFIG_PATH: file({ ...configuration(false), extra: 1 }) })).toThrow();
    expect(loadMobileNativeAuthConfiguration({})).toBeNull();
  });

  const clearAuth = async () => { await database.query("TRUNCATE mobile_auth.sms_challenges, mobile_auth.sms_send_reservations, mobile_auth.native_login_reservations"); };
  const countAuth = async () => (await database.query<{ challenges: number; sms: number; login: number }>(`SELECT
    (SELECT count(*)::int FROM mobile_auth.sms_challenges) AS challenges,
    (SELECT count(*)::int FROM mobile_auth.sms_send_reservations) AS sms,
    (SELECT count(*)::int FROM mobile_auth.native_login_reservations) AS login`)).rows[0];
  const seedExpired = async (count = 1) => {
    await database.query(`INSERT INTO mobile_auth.sms_challenges SELECT lpad(n::text,43,'x'), '+8613800138031', repeat('a',64), repeat('b',43), CURRENT_TIMESTAMP - interval '1 minute', 5 FROM generate_series(1,$1::int) n`, [count]);
    await database.query(`INSERT INTO mobile_auth.sms_send_reservations SELECT repeat('a',64), CURRENT_TIMESTAMP - interval '25 hours' FROM generate_series(1,$1::int)`, [count]);
    await database.query(`INSERT INTO mobile_auth.native_login_reservations SELECT repeat('a',64), CURRENT_TIMESTAMP - interval '11 minutes' FROM generate_series(1,$1::int)`, [count]);
  };

  it("cleans expiry boundaries but preserves live codes and active quota windows", async () => {
    await clearAuth();
    await database.run(async transaction => {
      await transaction.query(`INSERT INTO mobile_auth.sms_challenges VALUES
        (repeat('a',43), '+8613800138031', repeat('a',64), repeat('b',43), CURRENT_TIMESTAMP, 5),
        (repeat('b',43), '+8613800138031', repeat('a',64), repeat('b',43), CURRENT_TIMESTAMP + interval '1 minute', 5)`);
      await transaction.query(`INSERT INTO mobile_auth.sms_send_reservations VALUES
        (repeat('a',64), CURRENT_TIMESTAMP - interval '24 hours'), (repeat('b',64), CURRENT_TIMESTAMP - interval '23 hours 59 minutes')`);
      await transaction.query(`INSERT INTO mobile_auth.native_login_reservations VALUES
        (repeat('a',64), CURRENT_TIMESTAMP - interval '10 minutes'), (repeat('b',64), CURRENT_TIMESTAMP - interval '9 minutes')`);
      const result = await pruneMobileAuthRecords({ run: operation => operation(transaction) });
      expect(result).toEqual({ acquired: true, challenges: 1, smsReservations: 1, loginReservations: 1, batchLimitReached: false });
    });
    expect(await countAuth()).toEqual({ challenges: 1, sms: 1, login: 1 });
  });

  it("bounds each table to 5000 deletions and drains backlog in later passes", async () => {
    await clearAuth(); await seedExpired(5002);
    expect(await pruneMobileAuthRecords(database)).toEqual({ acquired: true, challenges: 5000, smsReservations: 5000, loginReservations: 5000, batchLimitReached: true });
    expect(await countAuth()).toEqual({ challenges: 2, sms: 2, login: 2 });
    expect(await pruneMobileAuthRecords(database)).toEqual({ acquired: true, challenges: 2, smsReservations: 2, loginReservations: 2, batchLimitReached: false });
  });

  it("skips a challenge held by a login transaction and collects it after release", async () => {
    await clearAuth(); await seedExpired();
    await database.run(async transaction => {
      await transaction.query("SELECT id FROM mobile_auth.sms_challenges FOR UPDATE");
      expect(await pruneMobileAuthRecords(database)).toMatchObject({ acquired: true, challenges: 0, smsReservations: 1, loginReservations: 1 });
    });
    expect((await pruneMobileAuthRecords(database)).challenges).toBe(1);
  });

  it("allows only one API worker to own a cleanup pass", async () => {
    await clearAuth(); await seedExpired();
    await database.run(async transaction => {
      await transaction.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [MOBILE_AUTH_RETENTION_LOCK]);
      expect(await pruneMobileAuthRecords(database)).toEqual({ acquired: false, challenges: 0, smsReservations: 0, loginReservations: 0, batchLimitReached: false });
      expect(await countAuth()).toEqual({ challenges: 1, sms: 1, login: 1 });
    });
    expect((await pruneMobileAuthRecords(database)).acquired).toBe(true);
  });

  it("rolls back earlier deletes if the last table cannot be cleaned", async () => {
    await clearAuth(); await seedExpired();
    await expect(pruneMobileAuthRecords({ run: operation => database.run(transaction => operation({
      query: (sql, parameters) => {
        if (sql.includes("DELETE FROM mobile_auth.native_login_reservations")) throw Error("synthetic cleanup fault");
        return transaction.query(sql, parameters);
      },
    })) })).rejects.toThrow("synthetic cleanup fault");
    expect(await countAuth()).toEqual({ challenges: 1, sms: 1, login: 1 });
  });

  it("preserves SMS failure budgets and login limits despite host-clock skew", async () => {
    await clearAuth();
    const store = createPostgresMobileSmsChallengeStore(database, new Uint8Array(32).fill(4));
    const service = createMobileSmsChallengeService({ store, pepper: new Uint8Array(32).fill(5), now: () => 0,
      delivery: { sendVerificationCode: async () => { throw Error("synthetic delivery failure"); } } });
    await expect(service.request("13800138031", "b".repeat(43), "203.0.113.80")).rejects.toMatchObject({ code: "UNAVAILABLE" });
    expect(await countAuth()).toEqual({ challenges: 0, sms: 5, login: 0 });
    await pruneMobileAuthRecords(database);
    // The caller's wildly different clock cannot bypass the DB-owned reservation window.
    expect(await store.reserve({ phone: "+8613800138031", networkKey: "203.0.113.80", now: Date.now() + 10 * 86400000 })).toBe(false);
    const quota = createPostgresNativeLoginQuota(database), keys = [{ key: "c".repeat(64), limit: 1, windowMs: 300000 }];
    expect(await quota.reserve(keys)).toBe(true); await pruneMobileAuthRecords(database);
    expect(await quota.reserve(keys)).toBe(false);
    expect(() => quota.reserve([{ ...keys[0]!, windowMs: 600001 }])).toThrow("MOBILE_AUTH_QUOTA_RETENTION_WINDOW_INVALID");
  });

  it.each([-600_000, 600_000])("gives a fresh SMS five database-clock minutes despite API clock skew %i ms", async skew => {
    await clearAuth();
    let code = "";
    const binding = "b".repeat(43);
    const store = createPostgresMobileSmsChallengeStore(database, new Uint8Array(32).fill(4));
    const service = createMobileSmsChallengeService({ store, pepper: new Uint8Array(32).fill(5), now: () => Date.now() + skew,
      delivery: { sendVerificationCode: async input => { code = input.code; } } });
    const sent = await service.request("13800138031", binding, "203.0.113.80");
    const row = await database.query<{ remaining: number }>("SELECT extract(epoch from expires_at - clock_timestamp())::float8 AS remaining FROM mobile_auth.sms_challenges WHERE id=$1", [sent.challengeId]);
    expect(row.rows[0]!.remaining).toBeGreaterThan(295);
    expect(row.rows[0]!.remaining).toBeLessThanOrEqual(300);
    expect(await service.verify(sent.challengeId, code, binding)).toEqual({ verifiedPhone: "+8613800138031" });
  });
  it("uses database expiry when consuming codes, matching cleanup", async () => {
    await clearAuth(); await seedExpired();
    const store = createPostgresMobileSmsChallengeStore(database, new Uint8Array(32).fill(4));
    expect(await store.consume({ id: "x".repeat(42) + "1", digest: "a".repeat(64), binding: "b".repeat(43), now: 0 })).toBeNull();
    expect((await countAuth())!.challenges).toBe(0);
  });

  it("connects scheduled cleanup to the API runtime without sending SMS or taking HTTP requests", async () => {
    await clearAuth(); await seedExpired();
    runtime.startRetention();
    await vi.waitFor(() => expect(runtime.snapshot().retention.lastResult).toBe("completed"));
    expect(await countAuth()).toEqual({ challenges: 0, sms: 0, login: 0 });
    await runtime.stop(); expect(runtime.snapshot().retention.stopped).toBe(true);
  });

});
