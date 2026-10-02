import { createHash, randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { auditObjects, lifecycleEvidence, readOnlyFetcher } from "../../ops/designer-workspace/saved-work-object-audit.mjs";
import * as storage from "../../server/engines/oss-private-result-storage.ts";
import * as transport from "../../server/engines/oss-private-transport.ts";
import * as identity from "../../server/context/ai-private-storage-identity.ts";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
const deps = { ...storage, ...transport, ...identity };
const xml = (body, status = 200) => new Response(body, { status });
const metadata = body => ({ status: 200, bytes: Buffer.from(body) });
async function setup() {
  const f = ossStorageFixture(), bytes = Buffer.from("synthetic audited bytes");
  const row = { generation_id: randomUUID(), user_id: randomUUID(), state: "active", binding_valid: true,
    cleanup_state: null, cleanup_eligible: true, expired: true, byte_length: bytes.length, content_type: "image/png",
    storage_identity: identity.ossPrivateStorageIdentity(f.config), sha256: createHash("sha256").update(bytes).digest("hex") };
  row.object_key = `ai-private-results/${row.user_id}/${row.generation_id}/${row.sha256}.png`;
  f.objects.set(row.object_key, { bytes, headers: new Headers({ "content-length": String(bytes.length),
    "content-type": "image/png", "cache-control": "private, no-store", "x-oss-server-side-encryption": "AES256" }) });
  let lifecycleCalls = 0;
  const controls = { lifecycle: () => xml("<Error><Code>NoSuchLifecycle</Code><RequestId>" + ++lifecycleCalls + "</RequestId></Error>", 404), denyObject: false };
  const fetcher = (address, init) => {
    const url = new URL(String(address));
    if (url.search === "?lifecycle") return Promise.resolve(controls.lifecycle());
    if (controls.denyObject && url.pathname !== "/") return Promise.resolve(xml("<Error><Code>AccessDenied</Code></Error>", 403));
    return f.fetcher(address, init);
  };
  return { ...f, row, bytes, storeControls: f.controls, controls, run: rows => auditObjects(rows ?? [row], f.config, deps, fetcher) };
}
describe("saved-work object audit reads existing bytes without restoring access", () => {
  it("verifies expired original bytes, permissions and hash, without modifying any object", async () => {
    const s = await setup(), before = s.objects.get(s.row.object_key);
    const result = await s.run();
    expect(result).toMatchObject({ summary: { total: 1, verifiedPresent: 1, recoveryCandidates: 1 },
      lifecycleReadyForRetention: true, lifecycleStable: true,
      works: [{ expired: true, object: "verified_present", cleanupEligible: true }] });
    expect(s.calls.every(call => call.method === "GET")).toBe(true);
    expect(s.objects.get(s.row.object_key)).toEqual(before);
    for (const secret of [s.row.user_id, s.row.generation_id, s.row.object_key, s.config.credentials.accessKeyId,
      s.config.credentials.secretAccessKey, s.row.sha256, "https://"]) expect(JSON.stringify(result)).not.toContain(secret);
  });
  it("only a named NoSuchKey is reported missing", async () => {
    const s = await setup(); s.objects.clear();
    expect((await s.run()).works[0].object).toBe("missing");
    s.controls.denyObject = true;
    expect((await s.run()).works[0].object).toBe("permission_denied");
  });
  it.each(["revoked", "identity", "owner", "key", "hash", "length", "binding"])("refuses invalid %s metadata before object retrieval", async mode => {
    const s = await setup();
    if (mode === "revoked") s.row.state = "revoked";
    if (mode === "identity") s.row.storage_identity = "oss-v1:" + "0".repeat(64);
    if (mode === "owner") s.row.user_id = randomUUID();
    if (mode === "key") s.row.object_key += "?redirect=private";
    if (mode === "hash") s.row.sha256 = "0".repeat(64);
    if (mode === "length") s.row.byte_length = 9 * 1024 * 1024;
    if (mode === "binding") s.row.binding_valid = false;
    expect((await s.run()).works[0].recoveryCandidate).toBe(false);
    expect(s.calls.some(call => call.key)).toBe(false);
  });
  it.each(["leased", "retry", "absence_observed"])("does not treat a cleanup %s record as recovery approval", async state => {
    const s = await setup(); s.row.cleanup_state = state;
    expect((await s.run()).works[0]).toMatchObject({ object: "verified_present", recoveryCandidate: false });
  });
  it("does not accept corrupt bytes or public bucket/object permissions", async () => {
    const s = await setup(); s.storeControls.corruptRead = true;
    expect((await s.run()).works[0].object).toBe("unverified");
    s.storeControls.corruptRead = false; s.storeControls.objectAcl = "public-read";
    expect((await s.run()).works[0].object).toBe("unverified");
    s.storeControls.public = "true"; await expect(s.run()).rejects.toThrow();
  });
  it("does not accept a wrong declared byte length", async () => {
    const s = await setup(); s.row.byte_length++;
    expect((await s.run()).works[0].object).toBe("unverified");
  });
  it("refuses an oversized work set and already expired deadline", async () => {
    const s = await setup(); await expect(s.run(Array(21).fill(s.row))).rejects.toThrow("AUDIT_WORK_LIMIT");
    const controller = new AbortController(); controller.abort();
    await expect(auditObjects([s.row], s.config, deps, s.fetcher, controller.signal)).rejects.toThrow();
  });
  it("detects lifecycle changes during reads and cannot call this retention-ready", async () => {
    const s = await setup(); let calls = 0;
    s.controls.lifecycle = () => xml(++calls === 1 ? "<LifecycleConfiguration/>" :
      "<LifecycleConfiguration><Rule><Status>Enabled</Status><Expiration><Days>1</Days></Expiration></Rule></LifecycleConfiguration>");
    const report = await s.run();
    expect(report.lifecycleStable).toBe(false); expect(report.lifecycleReadyForRetention).toBe(false);
  });
  it("can verify object bytes while lifecycle permission remains explicitly unknown", async () => {
    const s = await setup(); s.controls.lifecycle = () => xml("<Error><Code>AccessDenied</Code></Error>", 403);
    expect(await s.run()).toMatchObject({ lifecycle: { status: "permission_denied" },
      lifecycleReadyForRetention: false, summary: { verifiedPresent: 1 } });
  });
});
describe("OSS lifecycle reporting", () => {
  it.each([
    ["<LifecycleConfiguration/>", "no_enabled_rules"],
    ["<LifecycleConfiguration><Rule><Status>Disabled</Status><Expiration><Days>1</Days></Expiration></Rule></LifecycleConfiguration>", "no_enabled_rules"],
    ["<LifecycleConfiguration><Rule><Prefix>unrelated/</Prefix><Status>Enabled</Status><Expiration><Days>1</Days></Expiration></Rule></LifecycleConfiguration>", "enabled_rules_require_review"],
    ["<LifecycleConfiguration><Rule><Status>Enabled</Status><Filter><Tag><Key>unknown</Key></Tag></Filter><Transition><Days>30</Days></Transition></Rule></LifecycleConfiguration>", "enabled_rules_require_review"],
    ["<LifecycleConfiguration><Rule><Status>Unexpected</Status></Rule></LifecycleConfiguration>", "unknown"],
    ["<LifecycleConfiguration><NewRules/></LifecycleConfiguration>", "unknown"],
    ["<Error><Code>NoSuchBucket</Code></Error>", "unknown"],
    ["<!DOCTYPE LifecycleConfiguration><LifecycleConfiguration/>", "unknown"],
  ])("reports lifecycle XML conservatively (%s)", (body, status) => {
    expect(lifecycleEvidence(metadata(body), transport.ossXml).status).toBe(status);
  });
  it("rejects missing lifecycle without a named error and exposes no XML text", () => {
    const result = lifecycleEvidence({ status: 404, bytes: Buffer.from("SECRET upstream XML") }, transport.ossXml);
    expect(result.status).toBe("unknown"); expect(JSON.stringify(result)).not.toContain("SECRET");
  });
});
describe("read-only wire scope", () => {
  it.each(["PUT", "DELETE", "POST", "HEAD"])("refuses %s", async method => {
    const s = await setup(), fetcher = readOnlyFetcher(s.config, [s.row.object_key], () => { throw Error("MUST_NOT_CALL"); });
    expect(() => fetcher("https://synthetic-ai-private.oss-cn-shenzhen-internal.aliyuncs.com/" + s.row.object_key,
      { method, redirect: "error" })).toThrow("AUDIT_READ_SCOPE");
  });
  it.each(["https://evil.invalid/", "https://synthetic-ai-private.oss-cn-shenzhen-internal.aliyuncs.com/?delete",
    "https://synthetic-ai-private.oss-cn-shenzhen-internal.aliyuncs.com/not-confirmed.png"])("refuses another target or operation", async address => {
    const s = await setup();
    expect(() => readOnlyFetcher(s.config, [s.row.object_key])(address, { method: "GET", redirect: "error" })).toThrow("AUDIT_READ_SCOPE");
  });
});
