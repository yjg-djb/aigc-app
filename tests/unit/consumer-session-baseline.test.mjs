import assert from "node:assert/strict";
import test from "node:test";
import { randomBytes } from "node:crypto";
import { mkdtemp, open, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encryptSessionBaseline, decryptSessionBaseline, sealAndVerifySessionBaseline, prepareSessionBaselineRollback } from "../../ops/mobile-candidate/consumer-session-baseline.mjs";
import { prepareConsumerSessionPolicy } from "../../ops/mobile-candidate/consumer-session-policy-guard.mjs";

const realm = "ido-candidate-34bcd68236c945dcaa6c181b1d505867";
const context = { runtimeSha256: "a".repeat(64), manifestSha256: "b".repeat(64), runId: "c".repeat(24), identityVolume: "fixture-identity" };
function snapshot() {
  return [realm, "master", "ido-store", "ido-platform"].map((name, i) => ({
    realm: { id: `realm-${i}`, realm: name, enabled: true, ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600,
      accessTokenLifespan: 60, revokeRefreshToken: true, refreshTokenMaxReuse: 0 },
    clients: [{ id: `client-${i}`, clientId: i === 0 ? "ido-mobile" : `name-${i}`, enabled: true, secret: "synthetic-secret-only" }],
  }));
}
function fixture() {
  const before = snapshot(), key = randomBytes(32);
  return { snapshot: before, key, context, expectedSha256: prepareConsumerSessionPolicy(before).snapshotSha256 };
}

test("round trip restores exact original including private fields and uses fresh nonces", () => {
  const f = fixture(), first = encryptSessionBaseline(f.snapshot, f.key, context), second = encryptSessionBaseline(f.snapshot, f.key, context);
  assert.equal(first.includes(Buffer.from("synthetic-secret-only")), false);
  assert.notDeepEqual(first, second);
  assert.deepEqual(decryptSessionBaseline(first, f.key, context), { snapshot: f.snapshot, snapshotSha256: f.expectedSha256 });
});
test("ciphertext, nonce, header and tag tampering are rejected", () => {
  const f = fixture(), sealed = encryptSessionBaseline(f.snapshot, f.key, context);
  for (const index of [0, 35, 60, sealed.length - 1]) {
    const bad = Buffer.from(sealed); bad[index] ^= 1;
    assert.throws(() => decryptSessionBaseline(bad, f.key, context), { message: "SESSION_BASELINE_REFUSED" });
  }
});
test("a different key or maintenance context cannot open a baseline", () => {
  const f = fixture(), sealed = encryptSessionBaseline(f.snapshot, f.key, context);
  assert.throws(() => decryptSessionBaseline(sealed, randomBytes(32), context));
  for (const [field, value] of Object.entries({ runtimeSha256: "d".repeat(64), manifestSha256: "d".repeat(64), runId: "d".repeat(24), identityVolume: "different-volume" })) {
    assert.throws(() => decryptSessionBaseline(sealed, f.key, { ...context, [field]: value }));
  }
});
test("rejects malformed input and another backup format without disclosing payload", () => {
  const f = fixture();
  for (const sealed of [Buffer.from("PGDMPsynthetic-secret-only"), Buffer.alloc(0), Buffer.alloc(9 * 1024 * 1024)]) {
    assert.throws(() => decryptSessionBaseline(sealed, f.key, context), { message: "SESSION_BASELINE_REFUSED" });
  }
  assert.throws(() => encryptSessionBaseline(f.snapshot, f.key, { ...context, extra: true }));
  assert.throws(() => encryptSessionBaseline(f.snapshot, Buffer.alloc(31), context));
});
test("writes only encrypted bytes, reads them back, and refuses overwrite on real temporary files", async () => {
  const f = fixture(), folder = await mkdtemp(join(tmpdir(), "ido-session-baseline-")), path = join(folder, "baseline.aesgcm");
  try {
    const store = { assertLease: async () => true, writeNew: async value => {
      const file = await open(path, "wx", 0o600);
      try { await file.writeFile(value); await file.sync(); } finally { await file.close(); }
    }, read: () => readFile(path) };
    assert.equal(await sealAndVerifySessionBaseline({ ...f, store }), true);
    const preserved = await readFile(path);
    await assert.rejects(sealAndVerifySessionBaseline({ ...f, store }));
    assert.deepEqual(await readFile(path), preserved);
  } finally { await rm(folder, { recursive: true, force: true }); }
});
test("lost write acknowledgement never retries or proceeds to read verification", async () => {
  const f = fixture(); let writes = 0, reads = 0;
  const store = { assertLease: async () => true, writeNew: async () => { writes++; throw Error("synthetic-secret-only"); }, read: async () => { reads++; } };
  await assert.rejects(sealAndVerifySessionBaseline({ ...f, store }), { message: "SESSION_BASELINE_REFUSED" });
  assert.equal(writes, 1); assert.equal(reads, 0);
});
test("lease loss prevents writing or reporting verified success", async () => {
  for (const deniedAt of [1, 2, 3, 4]) {
    const f = fixture(); let checks = 0, writes = 0, saved;
    const store = { assertLease: async () => ++checks !== deniedAt,
      writeNew: async value => { writes++; saved = value; }, read: async () => saved };
    await assert.rejects(sealAndVerifySessionBaseline({ ...f, store }));
    assert.equal(writes, deniedAt <= 2 ? 0 : 1);
  }
});
test("different valid snapshot on readback cannot stand in for the original", async () => {
  const f = fixture(), other = snapshot(); other[0].clients[0].secret = "other-fixture";
  const store = { assertLease: async () => true, writeNew: async () => {}, read: async () => encryptSessionBaseline(other, f.key, context) };
  await assert.rejects(sealAndVerifySessionBaseline({ ...f, store }));
});
test("rollback proposal requires exact expected post-change state and returns no private data", () => {
  const f = fixture(), sealed = encryptSessionBaseline(f.snapshot, f.key, context), current = snapshot();
  Object.assign(current[0].realm, { ssoSessionIdleTimeout: 2592000, ssoSessionMaxLifespan: 7776000 });
  const proposal = prepareSessionBaselineRollback(sealed, f.key, context, current);
  assert.equal(proposal.onlineApplied, false);
  assert.deepEqual(proposal.request.body, { ssoSessionIdleTimeout: 300, ssoSessionMaxLifespan: 600 });
  assert.equal(JSON.stringify(proposal).includes("synthetic-secret-only"), false);
  current[1].realm.enabled = false;
  assert.throws(() => prepareSessionBaselineRollback(sealed, f.key, context, current));
  assert.throws(() => prepareSessionBaselineRollback(sealed, f.key, context, f.snapshot));
});
