import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from "./consumer-session-policy-guard.mjs";

// Distinct from identity PostgreSQL dumps. Host owns key sealing, the deployment
// lease and root-only, exclusive, fsynced storage. Never log the returned snapshot.
const magic = Buffer.from("ido-consumer-session-baseline-v1\n");
const limit = 8 * 1024 * 1024;
const ensure = value => { if (value !== true) throw Error("SESSION_BASELINE_REFUSED"); };
function aad(context) {
  ensure(context !== null && typeof context === "object" && !Array.isArray(context)
    && Object.keys(context).sort().join(",") === "identityVolume,manifestSha256,runId,runtimeSha256");
  ensure([context.runtimeSha256, context.manifestSha256].every(v => typeof v === "string" && /^[a-f0-9]{64}$/u.test(v))
    && typeof context.runId === "string" && /^[a-f0-9]{24}$/u.test(context.runId)
    && typeof context.identityVolume === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(context.identityVolume));
  return Buffer.from(JSON.stringify([magic.toString(), context.runId, context.runtimeSha256, context.manifestSha256, context.identityVolume]));
}
function keyValid(key) { ensure(Buffer.isBuffer(key) && key.length === 32); }

export function encryptSessionBaseline(snapshot, key, context) {
  let plain;
  try {
    keyValid(key);
    const associated = aad(context), plan = prepareConsumerSessionPolicy(snapshot);
    plain = Buffer.from(JSON.stringify({ snapshotSha256: plan.snapshotSha256, snapshot }));
    ensure(plain.length > 0 && plain.length <= limit);
    const nonce = randomBytes(12), cipher = createCipheriv("aes-256-gcm", key, nonce);
    cipher.setAAD(associated);
    return Buffer.concat([magic, nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  } catch { throw Error("SESSION_BASELINE_REFUSED"); }
  finally { plain?.fill(0); }
}

export function decryptSessionBaseline(sealed, key, context) {
  let unverified, plain;
  try {
    keyValid(key);
    const associated = aad(context);
    ensure(Buffer.isBuffer(sealed) && sealed.length > magic.length + 28 && sealed.length <= magic.length + 28 + limit
      && sealed.subarray(0, magic.length).equals(magic));
    const cipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(magic.length, magic.length + 12));
    cipher.setAAD(associated); cipher.setAuthTag(sealed.subarray(-16));
    unverified = cipher.update(sealed.subarray(magic.length + 12, -16));
    plain = Buffer.concat([unverified, cipher.final()]); // Authenticate before JSON decode.
    const record = JSON.parse(plain.toString("utf8"));
    ensure(record !== null && typeof record === "object" && Object.keys(record).sort().join(",") === "snapshot,snapshotSha256");
    ensure(prepareConsumerSessionPolicy(record.snapshot).snapshotSha256 === record.snapshotSha256);
    return record;
  } catch { throw Error("SESSION_BASELINE_REFUSED"); }
  finally { unverified?.fill(0); plain?.fill(0); }
}

/** store.writeNew must refuse any existing file and durably persist ciphertext;
 * read must return independently read bytes. No retry on ambiguous write results.
 * Key custody/zeroing belongs to the host, which may need it for later recovery.
 */
export async function sealAndVerifySessionBaseline({ snapshot, expectedSha256, key, context, store }) {
  try {
    const owned = structuredClone(snapshot), bound = structuredClone(context);
    ensure(prepareConsumerSessionPolicy(owned).snapshotSha256 === expectedSha256);
    ensure(await store.assertLease());
    const sealed = encryptSessionBaseline(owned, key, bound);
    ensure(await store.assertLease());
    await store.writeNew(sealed);
    ensure(await store.assertLease());
    const restored = decryptSessionBaseline(await store.read(), key, bound);
    ensure(restored.snapshotSha256 === expectedSha256);
    ensure(await store.assertLease());
    return true;
  } catch { throw Error("SESSION_BASELINE_REFUSED"); }
}

/** Produces a proposal only. The caller must recheck state under the same lease,
 * journal before any separately authorized rollback and verify its readback.
 */
export function prepareSessionBaselineRollback(sealed, key, context, current) {
  try {
    const before = decryptSessionBaseline(sealed, key, context);
    const verified = verifyConsumerSessionPolicyChange(before.snapshot, current);
    return Object.freeze({ status: "rollback-proposal-only", onlineApplied: false,
      beforeSha256: verified.beforeSha256, currentSha256: verified.afterSha256, request: verified.rollback });
  } catch { throw Error("SESSION_BASELINE_REFUSED"); }
}
