/** Operator-only evidence. No mutation, model dispatch, recovery or access grants. */
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const requireCheck = (ok, code) => { if (!ok) throw Error(code); };
export const MAX_WORKS = 20;
export const TARGET = Object.freeze({
  provider: "aliyun-oss", region: "cn-shenzhen", internal: true,
  bucket: "ido-ai-private-staging-34bcd682", expectedBucketOwner: "1124450751804435",
  timeoutMs: 12000,
});
export const IDENTITY = "oss-v1:bb1abf4352c739fab4274af35a85bb72783683f2a15a81e92888ba23e7e8a606";
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const extensions = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export function readOnlyFetcher(config, keys, fetcher = fetch) {
  const origin = `https://${config.bucket}.oss-${config.region}${config.internal ? "-internal" : ""}.aliyuncs.com`;
  const allowed = new Set(keys.map(key => "/" + key));
  return (address, init) => {
    const url = new URL(String(address));
    requireCheck(url.origin === origin && !url.username && !url.password && !url.hash &&
      init?.method === "GET" && init.redirect === "error" && !init.body &&
      (url.pathname === "/" ? ["?bucketInfo", "?policyStatus", "?versioning", "?lifecycle"].includes(url.search) :
        allowed.has(url.pathname) && ["", "?acl"].includes(url.search)), "AUDIT_READ_SCOPE");
    return fetcher(address, init);
  };
}
export function lifecycleEvidence(response, ossXml) {
  const digest = sha(response.bytes);
  try {
    const doc = ossXml(response.bytes);
    if (response.status === 404 && doc.Error?.Code === "NoSuchLifecycle")
      return { status: "none_configured", digest: sha("none_configured"), enabledRules: 0 };
    if (response.status === 403 && doc.Error?.Code === "AccessDenied")
      return { status: "permission_denied", digest };
    requireCheck(response.status === 200 && doc.LifecycleConfiguration !== undefined, "LIFECYCLE_UNKNOWN");
    const root = doc.LifecycleConfiguration;
    requireCheck(root === "" || root && typeof root === "object" && !Array.isArray(root), "LIFECYCLE_UNKNOWN");
    const value = root === "" ? [] : root.Rule === undefined ? [] : Array.isArray(root.Rule) ? root.Rule : [root.Rule];
    requireCheck(value.length <= 1000 && value.every(rule => rule && !Array.isArray(rule) &&
      ["Enabled", "Disabled"].includes(rule.Status)), "LIFECYCLE_UNKNOWN");
    requireCheck(root === "" || Object.keys(root).every(key => ["xmlns", "Rule", "AtimeBase"].includes(key)), "LIFECYCLE_UNKNOWN");
    const enabled = value.filter(rule => rule.Status === "Enabled");
    // Any enabled rule requires review, even if prefix/tag applicability is uncertain.
    return { status: enabled.length ? "enabled_rules_require_review" : "no_enabled_rules", digest: sha(JSON.stringify(root)),
      enabledRules: enabled.length,
      expirationRules: enabled.filter(rule => rule.Expiration !== undefined || rule.NoncurrentVersionExpiration !== undefined).length,
      transitionRules: enabled.filter(rule => rule.Transition !== undefined || rule.NoncurrentVersionTransition !== undefined).length };
  } catch { return { status: "unknown", digest }; }
}
function rowKey(row, identity) {
  if (!uuid.test(row.user_id) || !uuid.test(row.generation_id) || !/^[a-f0-9]{64}$/u.test(row.sha256) ||
      !Object.hasOwn(extensions, row.content_type) || !Number.isSafeInteger(row.byte_length) ||
      row.byte_length < 1 || row.byte_length > 8 * 1024 * 1024 || row.storage_identity !== identity) return null;
  const key = `ai-private-results/${row.user_id}/${row.generation_id}/${row.sha256}.${extensions[row.content_type]}`;
  return row.object_key === key ? key : null;
}
export async function auditObjects(rows, config, deps, fetcher = fetch, signal = AbortSignal.timeout(100000)) {
  requireCheck(Array.isArray(rows) && rows.length <= MAX_WORKS, "AUDIT_WORK_LIMIT");
  const identity = deps.ossPrivateStorageIdentity(config);
  const keys = rows.map(row => rowKey(row, identity)).filter(Boolean);
  const safeFetch = readOnlyFetcher(config, keys, fetcher);
  const store = deps.createOssPrivateResultStorage(config, safeFetch);
  const request = deps.createOssTransport(config, safeFetch);
  const lifecycle = async () => {
    try { return lifecycleEvidence(await request({ method: "GET", query: "lifecycle", maxBytes: 65536, signal }), deps.ossXml); }
    catch { return { status: "unknown" }; }
  };
  try {
    await store.preflight(signal);
    const first = await lifecycle(), results = [];
    for (const row of rows) {
      signal.throwIfAborted();
      const ref = createHash("md5").update(row.generation_id).digest("hex").slice(0, 12);
      const entry = { ref, object: "not_checked", state: ["active", "revoked"].includes(row.state) ? row.state : "missing",
        expired: row.expired === true, bindingValid: row.binding_valid === true, cleanupState: ["leased", "retry", "absence_observed"].includes(row.cleanup_state) ? row.cleanup_state : "none",
        cleanupEligible: row.cleanup_eligible === true, recoveryCandidate: false };
      const key = rowKey(row, identity);
      // Never retrieve a revoked/deleted owner's bytes or a record with broken provenance.
      if (!key || !entry.bindingValid) entry.object = "metadata_invalid";
      else if (row.state !== "active") entry.object = "revoked_not_read";
      else {
        try {
          const acl = await request({ method: "GET", key, query: "acl", maxBytes: 65536, signal });
          if (acl.status === 404 && deps.ossXml(acl.bytes).Error?.Code === "NoSuchKey") entry.object = "missing";
          else if (acl.status === 403) entry.object = "permission_denied";
          else if (acl.status !== 200) entry.object = "unverified";
          else {
            const bytes = await store.read(key, { maxBytes: row.byte_length, storageIdentity: identity, signal });
            requireCheck(bytes.length === row.byte_length && sha(bytes) === row.sha256, "AUDIT_CONTENT_MISMATCH");
            entry.object = "verified_present";
            entry.recoveryCandidate = row.cleanup_state === null;
          }
        } catch { entry.object = "unverified"; }
      }
      results.push(entry);
    }
    const last = await lifecycle();
    await store.preflight(signal);
    const safeLifecycle = ["none_configured", "no_enabled_rules"].includes(first.status) &&
      first.status === last.status && first.digest === last.digest;
    const summary = { total: results.length, verifiedPresent: 0, missing: 0, unverified: 0, recoveryCandidates: 0 };
    for (const row of results) {
      if (row.object === "verified_present") summary.verifiedPresent++;
      else if (row.object === "missing") summary.missing++;
      else summary.unverified++;
      if (row.recoveryCandidate) summary.recoveryCandidates++;
    }
    return { status: "saved_work_object_audit", lifecycle: first, lifecycleAfter: last,
      lifecycleStable: first.digest !== undefined && first.digest === last.digest && first.status === last.status,
      lifecycleReadyForRetention: safeLifecycle, summary, works: results };
  } finally { store.close(); }
}
export function verifySourcePins(pins, root = "/app") {
  const entries = Object.entries(pins);
  requireCheck(entries.length > 0 && entries.length <= 64, "AUDIT_SOURCE_CHANGED");
  for (const [name, pin] of entries) {
    requireCheck(/^server\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:ts|mjs)$/u.test(name) &&
      Number.isSafeInteger(pin?.bytes) && pin.bytes > 0 && pin.bytes <= 2097152 &&
      /^[a-f0-9]{64}$/u.test(pin?.sha256), "AUDIT_SOURCE_CHANGED");
    const path = root + "/" + name;
    for (let current = path; ; current = dirname(current)) {
      requireCheck(!lstatSync(current).isSymbolicLink(), "AUDIT_SOURCE_LINK");
      if (dirname(current) === current) break;
    }
    const info = lstatSync(path);
    requireCheck(info.isFile() && info.size === pin.bytes &&
      sha(readFileSync(path)) === pin.sha256, "AUDIT_SOURCE_CHANGED");
  }
  return { status: "saved_work_audit_sources_verified", files: entries.length };
}
export async function main(pins) {
  let stage = "source";
  try {
    verifySourcePins(pins);
    stage = "input";
    const raw = [];
    let length = 0;
    for await (const chunk of process.stdin) {
      length += chunk.length; requireCheck(length <= 65536, "AUDIT_INPUT_LIMIT"); raw.push(chunk);
    }
    const joined = Buffer.concat(raw);
    let input;
    try { input = JSON.parse(joined.toString("utf8")); } finally { joined.fill(0); raw.forEach(part => part.fill(0)); }
    requireCheck(input.count === input.rows.length && input.count <= MAX_WORKS && input.transactionReadOnly === "on", "AUDIT_INPUT_INVALID");
    stage = "configuration";
    for (const [name, expected] of Object.entries({ AGENT_APP_STORAGE_PROVIDER: TARGET.provider,
      AGENT_APP_OSS_REGION: TARGET.region, AGENT_APP_OSS_BUCKET: TARGET.bucket,
      AGENT_APP_OSS_EXPECTED_OWNER: TARGET.expectedBucketOwner, AGENT_APP_OSS_INTERNAL: "true",
      AGENT_APP_STORAGE_IDENTITY: IDENTITY })) requireCheck(process.env[name] === expected, "AUDIT_TARGET_CHANGED");
    const deps = { ...await import("/app/server/engines/oss-private-result-storage.ts"),
      ...await import("/app/server/engines/oss-private-transport.ts"),
      ...await import("/app/server/context/ai-private-storage-identity.ts") };
    requireCheck(deps.ossPrivateStorageIdentity(TARGET) === IDENTITY, "AUDIT_STORAGE_CHANGED");
    stage = "storage";
    const report = await auditObjects(input.rows, { ...TARGET, credentials: input.credentials }, deps);
    delete input.credentials;
    process.stdout.write(JSON.stringify(report));
  } catch (error) {
    // Only this module's fixed failure codes can cross the process boundary.
    const known = ["AUDIT_SOURCE_LINK", "AUDIT_SOURCE_CHANGED", "AUDIT_INPUT_LIMIT", "AUDIT_INPUT_INVALID",
      "AUDIT_TARGET_CHANGED", "AUDIT_STORAGE_CHANGED", "AUDIT_WORK_LIMIT", "AUDIT_READ_SCOPE"];
    const code = known.includes(error?.message) ? error.message : "AUDIT_UNVERIFIED";
    process.stdout.write(JSON.stringify({ status: "saved_work_object_audit_failed", stage, code }));
    process.exitCode = 1;
  }
}
