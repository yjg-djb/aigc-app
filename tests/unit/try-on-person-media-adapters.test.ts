// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createOssPrivateResultStorage } from "../../server/engines/oss-private-result-storage.ts";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { capturePersonPhotoSource, personPhotoFingerprint, personPhotoHash, personPhotoKeys, personPhotoReviewInput,
  type PersonPhotoReviewInput, type PersonPhotoSource } from "../../server/context/try-on-person-media.ts";
import type { SafetyReviewJournal, SafetyReviewProvider } from "../../server/context/agent-safety-review.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";
import { ossStorageFixture } from "../fixtures/oss-private-storage.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";

const signal = () => new AbortController().signal, closed: (() => void)[] = [];
afterEach(() => { closed.splice(0).forEach(close => close()); });
function source(storageIdentity: string): PersonPhotoSource {
  const id = randomUUID(), ownerId = randomUUID(), at = Date.now(), sha256 = personPhotoHash(safetyPng);
  const input = { idempotencyKey: randomUUID(), sha256, byteLength: safetyPng.byteLength, contentType: "image/png" as const,
    consent: { accepted: true as const, version: "synthetic-consent-v1", purpose: "personal_try_on" as const } };
  return capturePersonPhotoSource({ ...input, id, ownerId, requestFingerprint: personPhotoFingerprint(input), storageIdentity,
    ...personPhotoKeys(ownerId, id, sha256, "image/png"), createdAt: new Date(at).toISOString(),
    expiresAt: new Date(at + 3600_000).toISOString(), uploadExpiresAt: new Date(at + 300_000).toISOString(),
    consentVersion: input.consent.version, consentPurpose: input.consent.purpose, consentAcceptedAt: new Date(at).toISOString(),
    reviewScopeHash: "a".repeat(64), reviewPolicyVersion: "synthetic-policy-v1" });
}
describe("personal photo uses actual private storage adapters", () => {
  it("S3 writes distinct immutable quarantine/approved keys with encryption, checksum, no-store and owner assertion", async () => {
    const h = syntheticPrivateS3(1000), s = source(h.storage.storageIdentity); closed.push(() => h.storage.close());
    const mutable = Buffer.from(safetyPng), pending = h.storage.writeQuarantine(s, mutable, signal()); mutable.fill(0); await pending;
    await h.storage.writeApproved(s, safetyPng, signal());
    const puts = h.calls.filter(call => call.operation === "put"); expect(puts).toHaveLength(2);
    expect(puts.map(call => call.request.path)).toEqual(expect.arrayContaining([
      `/${h.config.bucket}/${s.quarantineKey}`, `/${h.config.bucket}/${s.objectKey}`]));
    for (const call of puts) expect(call.request.headers).toMatchObject({ "if-none-match": "*", "cache-control": "private, no-store",
      "x-amz-server-side-encryption": "AES256", "x-amz-checksum-sha256": Buffer.from(s.sha256, "hex").toString("base64"),
      "x-amz-expected-bucket-owner": h.config.expectedBucketOwner });
    expect(await h.storage.read(s.objectKey, { signal: signal(), maxBytes: s.byteLength, storageIdentity: s.storageIdentity })).toEqual(safetyPng);
    await h.storage.writeQuarantine(s, safetyPng, signal()); expect(h.objects.size).toBe(2);
    const stored = h.objects.get(`/${h.config.bucket}/${s.quarantineKey}`)!; stored.bytes = Buffer.alloc(s.byteLength);
    await expect(h.storage.writeQuarantine(s, safetyPng, signal())).rejects.toThrow(); expect(stored.bytes).toEqual(Buffer.alloc(s.byteLength));
  });
  it("OSS uses native private ACL/forbid-overwrite and validates both namespaces before read/deletion", async () => {
    const h = ossStorageFixture(), storage = createOssPrivateResultStorage(h.config, h.fetcher), s = source(storage.storageIdentity);
    closed.push(() => storage.close()); await storage.writeQuarantine(s, safetyPng, signal()); await storage.writeApproved(s, safetyPng, signal());
    const puts = h.calls.filter(call => call.method === "PUT"); expect(puts.map(call => call.key)).toEqual([s.quarantineKey, s.objectKey]);
    for (const call of puts) { expect(call.headers.get("x-oss-object-acl")).toBe("private");
      expect(call.headers.get("x-oss-forbid-overwrite")).toBe("true"); expect(call.headers.get("x-oss-server-side-encryption")).toBe("AES256");
      expect(call.headers.get("cache-control")).toBe("private, no-store"); }
    await storage.writeApproved(s, safetyPng, signal()); expect(h.objects.size).toBe(2);
    h.controls.objectAcl = "public-read";
    await expect(storage.read(s.objectKey, { signal: signal(), maxBytes: s.byteLength, storageIdentity: s.storageIdentity })).rejects.toThrow();
    h.controls.objectAcl = "private";
    for (const key of [s.quarantineKey, s.objectKey]) expect(await storage.remove(key, signal(), s.storageIdentity)).toEqual({ objectKey: key, outcome: "absence_observed" });
    expect(h.objects.size).toBe(0);
  });
  it.each(["S3", "OSS"] as const)("%s refuses malformed/rebound descriptors, corrupt bytes and changed destination before IO", async backend => {
    const h = syntheticPrivateS3(1000), o = ossStorageFixture(), oss = createOssPrivateResultStorage(o.config, o.fetcher);
    closed.push(() => h.storage.close(), () => oss.close()); const storage = backend === "S3" ? h.storage : oss, s = source(storage.storageIdentity);
    for (const broken of [{ ...s, objectKey: s.quarantineKey }, { ...s, ownerId: randomUUID() }, { ...s, consentPurpose: "public" },
      { ...s, storageIdentity: "oss-v1:" + "f".repeat(64) }])
      await expect(storage.writeApproved(broken as PersonPhotoSource, safetyPng, signal())).rejects.toThrow();
    await expect(storage.writeQuarantine(s, Buffer.alloc(s.byteLength), signal())).rejects.toThrow();
    expect(h.calls).toHaveLength(0); expect(o.calls).toHaveLength(0);
  });
  it("OSS lost upload reply causes one conditional PUT; explicit same-ticket retry can verify but cannot overwrite", async () => {
    const h = ossStorageFixture(), storage = createOssPrivateResultStorage(h.config, h.fetcher), s = source(storage.storageIdentity); closed.push(() => storage.close());
    h.controls.losePutResponse = true; await expect(storage.writeQuarantine(s, safetyPng, signal())).rejects.toThrow();
    expect(h.calls.filter(call => call.method === "PUT")).toHaveLength(1); expect(h.objects.size).toBe(1);
    h.controls.losePutResponse = false; await storage.writeQuarantine(s, safetyPng, signal());
    expect(h.calls.filter(call => call.method === "PUT")).toHaveLength(2); expect(h.objects.get(s.quarantineKey)!.bytes).toEqual(safetyPng);
    const before = h.calls.length; h.controls.conflictCode = "OperationAborted";
    await expect(storage.writeQuarantine(s, safetyPng, signal())).rejects.toThrow();
    expect(h.calls.slice(before).filter(call => call.key).map(call => call.method)).toEqual(["PUT"]);
  });
});

function safetySetup() {
  const s = source("oss-v1:" + "c".repeat(64)), input = personPhotoReviewInput(s);
  const result = { decision: "allow" as const, sha256: s.sha256, reviewId: randomUUID(), policyVersion: s.reviewPolicyVersion };
  const journal: SafetyReviewJournal = { claim: vi.fn(async () => ({ acquired: true, token: randomUUID(), result: null })),
    complete: vi.fn(async () => {}), uncertain: vi.fn(async () => {}), assertAcceptance: vi.fn(async () => {}) };
  const provider: SafetyReviewProvider = { scopeHash: s.reviewScopeHash, policyVersion: s.reviewPolicyVersion, review: vi.fn(async () => result) };
  const service = createAgentSafetyReviewService(journal, provider, { maxCalls: 20, acceptanceId: "b".repeat(64) });
  return { input, result, journal, provider, service };
}
describe("personal photo uses existing durable safety service", () => {
  it("passes the fixed shared scope and maximum to the journal and commits the exact receipt", async () => {
    const h = safetySetup(); expect(await h.service.reviewPersonal(h.input, safetyPng, signal())).toEqual(h.result);
    expect(h.journal.assertAcceptance).toHaveBeenCalledWith("b".repeat(64), h.input.scopeHash);
    expect(h.journal.claim).toHaveBeenCalledWith(h.input, 20); expect(h.provider.review).toHaveBeenCalledOnce();
    expect(h.journal.complete).toHaveBeenCalledWith(h.input, expect.any(String), h.result);
  });
  it("freezes input and bytes before waiting on acceptance", async () => {
    const h = safetySetup(), mutable = { ...h.input }, bytes = Buffer.from(safetyPng);
    let release!: () => void; vi.mocked(h.journal.assertAcceptance).mockImplementation(() => new Promise(resolve => { release = resolve; }));
    const pending = h.service.reviewPersonal(mutable, bytes, signal()); bytes.fill(0);
    mutable.scopeHash = "d".repeat(64); mutable.inputSha256 = "e".repeat(64); mutable.sha256 = personPhotoHash(bytes);
    release(); await pending;
    expect(h.journal.claim).toHaveBeenCalledWith(h.input, 20);
    expect(h.provider.review).toHaveBeenCalledWith(h.input.dataId, safetyPng, expect.any(AbortSignal));
  });
  it.each(["scopeHash", "policyVersion", "purpose", "dataId", "inputSha256", "sha256"] as const)("rejects a changed %s before acceptance/journal/provider", async field => {
    const h = safetySetup(); await expect(h.service.reviewPersonal({ ...h.input, [field]: "wrong" } as PersonPhotoReviewInput, safetyPng, signal())).rejects.toThrow();
    expect(h.journal.claim).not.toHaveBeenCalled(); expect(h.provider.review).not.toHaveBeenCalled(); expect(h.journal.assertAcceptance).not.toHaveBeenCalled();
  });
  it("rejects non-image bytes even if the hash matches", async () => {
    const h = safetySetup(), bytes = Buffer.alloc(safetyPng.length);
    await expect(h.service.reviewPersonal({ ...h.input, sha256: personPhotoHash(bytes) }, bytes, signal())).rejects.toThrow();
    expect(h.provider.review).not.toHaveBeenCalled(); expect(h.journal.claim).not.toHaveBeenCalled();
  });
  it("cannot send when acceptance, shared quota or a prior unknown claim fails", async () => {
    const h = safetySetup(); vi.mocked(h.journal.assertAcceptance).mockRejectedValueOnce(Error("acceptance absent"));
    await expect(h.service.reviewPersonal(h.input, safetyPng, signal())).rejects.toThrow(); expect(h.journal.claim).not.toHaveBeenCalled();
    vi.mocked(h.journal.claim).mockRejectedValueOnce(Error("shared budget exhausted"));
    await expect(h.service.reviewPersonal(h.input, safetyPng, signal())).rejects.toThrow();
    vi.mocked(h.journal.claim).mockResolvedValueOnce({ acquired: false, token: randomUUID(), result: null });
    await expect(h.service.reviewPersonal(h.input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    expect(h.provider.review).not.toHaveBeenCalled();
  });
  it("reuses a completed receipt without another POST and records an unknown reply once", async () => {
    const h = safetySetup(); vi.mocked(h.journal.claim).mockResolvedValueOnce({ acquired: false, token: randomUUID(), result: h.result });
    expect(await h.service.reviewPersonal(h.input, safetyPng, signal())).toEqual(h.result); expect(h.provider.review).not.toHaveBeenCalled();
    vi.mocked(h.provider.review).mockRejectedValueOnce(Error("synthetic transport uncertainty"));
    await expect(h.service.reviewPersonal(h.input, safetyPng, signal())).rejects.toMatchObject({ code: "AI_SAFETY_RESPONSE_UNKNOWN" });
    expect(h.provider.review).toHaveBeenCalledOnce(); expect(h.journal.uncertain).toHaveBeenCalledOnce(); expect(h.journal.complete).not.toHaveBeenCalled();
  });
});
