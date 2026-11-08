import assert from "node:assert/strict";
import test from "node:test";
import { createMobileSmsChallengeService, normalizeMobilePhone } from "../../server/auth/mobileSmsChallenge.ts";

// Isolated test store, not production persistence or authentication evidence.
function fixture() {
  const rows = new Map(); let delivered, time = 0, allowed = true;
  const store = {
    async reserve() { return allowed; },
    async put(row) { rows.set(row.id, { ...row, expiresAt: time + row.ttlMs }); },
    async remove(id) { rows.delete(id); },
    async consume({ id, digest, binding, now }) {
      const row = rows.get(id);
      if (!row) return null;
      if (row.expiresAt <= now || row.attempts <= 0) { rows.delete(id); return null; }
      row.attempts--;
      if (row.digest !== digest || row.binding !== binding) return null;
      rows.delete(id); return { phone: row.phone };
    },
  };
  const delivery = { async sendVerificationCode(input) { delivered = input; } };
  const service = createMobileSmsChallengeService({ store, delivery, pepper: new Uint8Array(32).fill(9), now: () => time });
  return { service, store, delivery, rows, delivered: () => delivered, setTime: value => { time = value; }, expire: () => { time = 300000; }, limit: () => { allowed = false; } };
}
const binding = "a".repeat(43);
test("phone normalization never turns an internal account name into a phone", () => {
  assert.equal(normalizeMobilePhone("13800138000"), "+8613800138000");
  assert.equal(normalizeMobilePhone(" +8613800138000 "), "+8613800138000");
  assert.throws(() => normalizeMobilePhone("ido-user"), { code: "INVALID_INPUT" });
});
test("SMS is random, stored as keyed digest, consumed once and never returns a token", async () => {
  const f = fixture(); const receipt = await f.service.request("13800138000", binding, "test-network");
  assert.match(f.delivered().code, /^[0-9]{6}$/u);
  const row = f.rows.get(receipt.challengeId);
  assert.equal("code" in row, false); assert.equal(row.digest.length, 64);
  assert.equal("code" in receipt, false);
  assert.deepEqual(await f.service.verify(receipt.challengeId, f.delivered().code, binding), { verifiedPhone: "+8613800138000" });
  await assert.rejects(f.service.verify(receipt.challengeId, f.delivered().code, binding), { code: "INVALID_CODE" });
});
test("expired, wrong binding and exhausted attempts fail closed", async () => {
  const f = fixture(); const r = await f.service.request("13800138000", binding, "test-network");
  for (let i = 0; i < 5; i++) await assert.rejects(f.service.verify(r.challengeId, f.delivered().code, "b".repeat(43)), { code: "INVALID_CODE" });
  await assert.rejects(f.service.verify(r.challengeId, f.delivered().code, binding), { code: "INVALID_CODE" });
  const next = await f.service.request("13800138000", binding, "test-network"); f.expire();
  await assert.rejects(f.service.verify(next.challengeId, f.delivered().code, binding), { code: "INVALID_CODE" });
});
test("the correct code is accepted just before five minutes and rejected at expiry", async () => {
  const f = fixture();
  const valid = await f.service.request("13800138000", binding, "test-network");
  const validCode = f.delivered().code;
  f.setTime(299999);
  assert.deepEqual(await f.service.verify(valid.challengeId, validCode, binding), { verifiedPhone: "+8613800138000" });
  f.setTime(0);
  const expired = await f.service.request("13800138000", binding, "test-network");
  const expiredCode = f.delivered().code;
  f.setTime(300000);
  await assert.rejects(f.service.verify(expired.challengeId, expiredCode, binding), { code: "INVALID_CODE" });
});
test("rate limit precedes delivery", async () => {
  const f = fixture(); f.limit();
  await assert.rejects(f.service.request("13800138000", binding, "test-network"), { code: "RATE_LIMITED" });
  assert.equal(f.delivered(), undefined); assert.equal(f.rows.size, 0);
});
test("failed delivery removes challenge and redacts provider payload", async () => {
  const f = fixture(); f.delivery.sendVerificationCode = async () => { throw Error("synthetic-provider-secret"); };
  await assert.rejects(f.service.request("13800138000", binding, "test-network"), e => e.code === "UNAVAILABLE" && !e.cause && !String(e).includes("synthetic-provider-secret"));
  assert.equal(f.rows.size, 0);
});
