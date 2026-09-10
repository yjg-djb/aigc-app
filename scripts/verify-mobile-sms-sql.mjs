import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { createPostgresMobileSmsChallengeStore } from "../server/storage/postgres/mobile-sms-challenge-store.ts";
import { createMobileSmsChallengeService } from "../server/auth/mobileSmsChallenge.ts";
import { createPostgresNativeLoginQuota } from "../server/storage/postgres/mobile-native-quota.ts";

// Explicit isolated test dependency. Never consumes DATABASE_URL or connects to
// a running database. PGlite is not proof of multi-process PostgreSQL locking.
const resolveTestRuntime = createRequire(new URL("../.tmp/sms-sql-check/package.json", import.meta.url));
const { PGlite } = await import(pathToFileURL(resolveTestRuntime.resolve("@electric-sql/pglite")).href);
const pg = await PGlite.create();
const executor = db => ({ async query(sql, parameters) {
  const result = await db.query(sql, parameters);
  return { rows: result.rows, rowCount: result.affectedRows ?? result.rows.length };
} });
const database = { ...executor(pg), run: operation => pg.transaction(tx => operation(executor(tx))) };
const store = createPostgresMobileSmsChallengeStore(database, new Uint8Array(32).fill(1));
const binding = "a".repeat(43);
let now = 1000000, sent;
const service = createMobileSmsChallengeService({ store, pepper: new Uint8Array(32).fill(2), now: () => now,
  delivery: { async sendVerificationCode(input) { sent = input.code; } } });
try {
  await pg.exec(await readFile(new URL("../ops/mobile-candidate/mobile-phone-auth.sql", import.meta.url), "utf8"));
  await pg.exec(await readFile(new URL("../ops/mobile-candidate/mobile-native-login-quota.sql", import.meta.url), "utf8"));
  const nativeQuota = createPostgresNativeLoginQuota(database);
  const quotaKeys = [{ key: "a".repeat(64), limit: 1, windowMs: 60000 }, { key: "b".repeat(64), limit: 10, windowMs: 60000 }];
  assert.equal(await nativeQuota.reserve(quotaKeys), true);
  assert.equal(await nativeQuota.reserve(quotaKeys), false);
  assert.equal((await pg.query("SELECT count(*)::int AS count FROM mobile_auth.native_login_reservations")).rows[0].count, 2);
  await pg.query("UPDATE mobile_auth.native_login_reservations SET reserved_at=clock_timestamp()-interval '2 minutes'");
  assert.equal(await nativeQuota.reserve(quotaKeys), true);
  console.log("Native login quota SQL verified: reserve, deny without partial inserts, expiry.");
  const receipt = await service.request("13800138000", binding, "synthetic-network");
  const code = sent;
  await assert.rejects(service.request("13800138000", binding, "synthetic-network"), { code: "RATE_LIMITED" });
  const results = await Promise.allSettled([service.verify(receipt.challengeId, code, binding), service.verify(receipt.challengeId, code, binding)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.equal(results.filter(r => r.status === "rejected").length, 1);
  now += 60000;
  const failed = await service.request("13800138000", binding, "synthetic-network");
  for (let i = 0; i < 5; i++) await assert.rejects(service.verify(failed.challengeId, sent, "b".repeat(43)), { code: "INVALID_CODE" });
  assert.equal((await pg.query("SELECT count(*)::int AS count FROM mobile_auth.sms_challenges")).rows[0].count, 0);
  now += 60000;
  const expired = await service.request("13800138000", binding, "synthetic-network");
  now += 300000;
  await assert.rejects(service.verify(expired.challengeId, sent, binding), { code: "INVALID_CODE" });
  assert.equal((await pg.query("SELECT count(*)::int AS count FROM mobile_auth.sms_challenges")).rows[0].count, 0);
  // Remaining hourly allowance is 2; denied reservations insert no quota rows.
  await service.request("13800138000", binding, "synthetic-network"); now += 60000;
  await service.request("13800138000", binding, "synthetic-network"); now += 60000;
  await assert.rejects(service.request("13800138000", binding, "synthetic-network"), { code: "RATE_LIMITED" });
  assert.equal((await pg.query("SELECT count(*)::int AS count FROM mobile_auth.sms_send_reservations")).rows[0].count, 20);
  for (let hour = 0; hour < 10; hour++) {
    assert.equal(await store.reserve({ phone: "+8613900139000", networkKey: "daily-test", now: 1000000 + hour * 3600000 }), true);
  }
  assert.equal(await store.reserve({ phone: "+8613900139000", networkKey: "daily-test", now: 1000000 + 10 * 3600000 }), false);
  for (let index = 0; index < 30; index++) {
    assert.equal(await store.reserve({ phone: `+86${13800000000 + index}`, networkKey: "network-test", now: 2000000 }), true);
  }
  assert.equal(await store.reserve({ phone: "+8613800000099", networkKey: "network-test", now: 2000000 }), false);
  console.log("SMS SQL verified: schema, minute/hour/day/network sliding quotas, single consumption, attempt exhaustion and expiry (isolated PGlite; not multi-worker acceptance).");
} finally { await pg.close(); }
