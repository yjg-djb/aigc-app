// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { createAgentSafetyReviewService } from "../../server/orchestration/agent-safety-review-service.ts";
import { createTryOnPersonMediaService } from "../../server/orchestration/try-on-person-media-service.ts";
import { personPhotoError, personPhotoHash, personPhotoReviewInput, personPhotoSnapshot,
  type PersonPhotoRecord, type PersonPhotoRepository, type PersonPhotoReview, type PersonPhotoSource, type PersonPhotoStorage } from "../../server/context/try-on-person-media.ts";
import type { SafetyDecision, SafetyReviewInput, SafetyReviewJournal, SafetyReviewProvider } from "../../server/context/agent-safety-review.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
import { syntheticPersonPhotoImageValidator } from "../fixtures/person-photo-image-validator.ts";

type Completed = { readonly dataId: string; readonly decision: SafetyDecision["decision"] };
type RecoveryRepository = PersonPhotoRepository & { readCompletedReview(source: PersonPhotoSource, token: string): Promise<Completed | null> };
type Entry = { readonly input: SafetyReviewInput; readonly token: string; readonly state: "started" | "completed" | "uncertain"; readonly result: SafetyDecision | null };
const signal = () => new AbortController().signal;
const unexpected = async (): Promise<never> => { throw Error("Unexpected recovery fixture operation"); };

async function fixture(decision: SafetyDecision["decision"] = "allow") {
  const owner = randomUUID(), objects = new Map<string, Uint8Array>();
  let row: PersonPhotoRecord | null = null, entry: Entry | null = null;
  const controls = { active: true, now: Date.now(), failTransition: true, loseApprovedReply: false, failProvider: false };
  const current = () => { if (!row) throw Error("Photo fixture has not begun"); return row; };
  function bound(source: PersonPhotoSource, token: string) {
    const value = current();
    return controls.active && value.state === "reviewing" && value.claimToken === token
      && Date.parse(value.source.expiresAt) > controls.now && personPhotoSnapshot(value.source) === personPhotoSnapshot(source);
  }
  const repository = {
    begin: vi.fn<PersonPhotoRepository["begin"]>(async source => {
      row = { source, state: "uploading", claimToken: null, reviewDataId: null, reviewDecision: null, revokedAt: null, lastAbsenceAt: null };
      return row;
    }),
    get: vi.fn<PersonPhotoRepository["get"]>(async (actor, id) => {
      const value = current(); if (!controls.active || actor !== owner || id !== value.source.id) throw personPhotoError(); return value;
    }),
    claimReview: vi.fn<PersonPhotoRepository["claimReview"]>(async (source, token) => {
      const value = current();
      if (value.state !== "uploading" || personPhotoSnapshot(value.source) !== personPhotoSnapshot(source)) return false;
      row = { ...value, state: "reviewing", claimToken: token }; return true;
    }),
    readCompletedReview: vi.fn<RecoveryRepository["readCompletedReview"]>(async (source, token) => {
      if (!bound(source, token) || entry?.state !== "completed" || !entry.result) return null;
      const expected = personPhotoReviewInput(source);
      if (JSON.stringify(entry.input) !== JSON.stringify(expected)) return null;
      return { dataId: expected.dataId, decision: entry.result.decision };
    }),
    recordReview: vi.fn<PersonPhotoRepository["recordReview"]>(async (source, token, dataId, result) => {
      if (controls.failTransition) { controls.failTransition = false; throw Error("Synthetic process loss after committed safety journal"); }
      if (!bound(source, token) || entry?.state !== "completed" || entry.input.dataId !== dataId || entry.result?.decision !== result) throw personPhotoError();
      row = { ...current(), state: result === "allow" ? "publishing" : "rejected", reviewDataId: dataId, reviewDecision: result }; return row;
    }),
    reviewUnknown: vi.fn<PersonPhotoRepository["reviewUnknown"]>(async (source, token) => {
      if (bound(source, token)) row = { ...current(), state: "review_unknown" };
    }),
    publish: vi.fn<PersonPhotoRepository["publish"]>(async source => {
      const value = current();
      if (!controls.active || !["publishing", "available"].includes(value.state) || personPhotoSnapshot(source) !== personPhotoSnapshot(value.source)) throw personPhotoError();
      row = { ...value, state: "available" }; return row;
    }),
    revoke: vi.fn<PersonPhotoRepository["revoke"]>(async () => { row = { ...current(), state: "revoked", revokedAt: new Date(controls.now).toISOString() }; return row; }),
    claimCleanup: unexpected, finishCleanup: unexpected, createReadGrant: unexpected, authorizeReadGrant: unexpected,
  } satisfies RecoveryRepository;
  const journal: SafetyReviewJournal = {
    assertAcceptance: vi.fn(async () => {}),
    claim: vi.fn(async input => {
      if (entry) return { acquired: false, token: entry.token, result: entry.result };
      entry = { input: { ...input }, token: randomUUID(), state: "started", result: null };
      return { acquired: true, token: entry.token, result: null };
    }),
    complete: vi.fn(async (input, token, result) => { entry = { input: { ...input }, token, state: "completed", result }; }),
    uncertain: vi.fn(async (input, token) => { entry = { input: { ...input }, token, state: "uncertain", result: null }; }),
  };
  const provider: SafetyReviewProvider = { scopeHash: "a".repeat(64), policyVersion: "synthetic-v1", review: vi.fn(async () => {
    if (controls.failProvider) throw Error("Synthetic unknown provider response");
    return { decision, sha256: personPhotoHash(safetyPng), reviewId: "synthetic-committed-review", policyVersion: "synthetic-v1" };
  }) };
  const review = createAgentSafetyReviewService(journal, provider, { maxCalls: 1, acceptanceId: "b".repeat(64) });
  const storage = {
    storageIdentity: "oss-v1:" + "c".repeat(64),
    read: vi.fn<PersonPhotoStorage["read"]>(async key => {
      const bytes = objects.get(key); if (!bytes) throw Error("Synthetic missing object"); return Buffer.from(bytes);
    }),
    writeQuarantine: vi.fn<PersonPhotoStorage["writeQuarantine"]>(async (source, bytes) => { objects.set(source.quarantineKey, Buffer.from(bytes)); }),
    writeApproved: vi.fn<PersonPhotoStorage["writeApproved"]>(async (source, bytes) => {
      objects.set(source.objectKey, Buffer.from(bytes)); if (controls.loseApprovedReply) throw Error("Synthetic conditional PUT response lost");
    }),
    remove: unexpected,
  } satisfies PersonPhotoStorage;
  const create = (currentReview: PersonPhotoReview = review) => createTryOnPersonMediaService(repository, storage, currentReview,
    { retentionMs: 3600000, uploadTtlMs: 300000, consentVersion: "synthetic-v1", now: () => controls.now, imageValidator: syntheticPersonPhotoImageValidator });
  const service = create();
  const photo = await service.begin(owner, { idempotencyKey: randomUUID(), sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length,
    contentType: "image/png", consent: { accepted: true, version: "synthetic-v1", purpose: "personal_try_on" } });
  await service.upload(owner, photo.id, safetyPng, signal());
  async function interrupt() {
    await expect(service.complete(owner, photo.id, signal())).rejects.toThrow("Synthetic process loss");
    expect(current().state).toBe("reviewing"); expect(entry?.state).toBe("completed");
    expect(provider.review).toHaveBeenCalledOnce(); expect(storage.writeApproved).not.toHaveBeenCalled();
  }
  return { owner, photo, service, create, interrupt, repository, journal, provider, storage, controls, objects, current,
    changeEntry: (value: Entry | null) => { entry = value; }, entry: () => entry };
}

describe("original completed personal-photo review recovery", () => {
  it("recovers after journal completion and media transition loss without another paid review or claim", async () => {
    const h = await fixture(); await h.interrupt(); const before = h.current();
    const value = await h.create().complete(h.owner, h.photo.id, signal());
    expect(value.state).toBe("available"); expect(h.current()).toMatchObject({ claimToken: before.claimToken, source: before.source, reviewDecision: "allow" });
    expect(h.repository.readCompletedReview).toHaveBeenCalledWith(before.source, before.claimToken);
    expect(h.provider.review).toHaveBeenCalledOnce(); expect(h.journal.claim).toHaveBeenCalledOnce(); expect(h.repository.claimReview).toHaveBeenCalledOnce();
    expect(h.storage.writeApproved).toHaveBeenCalledExactlyOnceWith(before.source, safetyPng, expect.any(AbortSignal));
    expect((await h.create().readAuthorized(h.owner, h.photo.id, signal())).sha256).toBe(before.source.sha256);
  });
  it.each(["review", "block"] as const)("recovers a committed %s as rejected without any approved write", async decision => {
    const h = await fixture(decision); await h.interrupt();
    expect((await h.create().complete(h.owner, h.photo.id, signal())).state).toBe("rejected");
    expect(h.current().reviewDecision).toBe(decision); expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.provider.review).toHaveBeenCalledOnce();
  });
  it("uses the original completed policy evidence after provider configuration changes without dispatching under the new policy", async () => {
    const h = await fixture(); await h.interrupt(); const before = h.current();
    const reviewPersonal = vi.fn<PersonPhotoReview["reviewPersonal"]>(unexpected);
    expect((await h.create({ scopeHash: "d".repeat(64), policyVersion: "different-policy", reviewPersonal }).complete(h.owner, h.photo.id, signal())).state).toBe("available");
    expect(h.current().source).toEqual(before.source); expect(reviewPersonal).not.toHaveBeenCalled(); expect(h.provider.review).toHaveBeenCalledOnce();
  });
  it.each(["missing", "started", "uncertain"] as const)("keeps reviewing when the journal is %s instead of inventing approval", async state => {
    const h = await fixture(); await h.interrupt(); const entry = h.entry()!;
    h.changeEntry(state === "missing" ? null : { ...entry, state, result: null });
    expect((await h.create().complete(h.owner, h.photo.id, signal())).state).toBe("reviewing");
    expect(h.repository.recordReview).toHaveBeenCalledOnce(); expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.provider.review).toHaveBeenCalledOnce();
  });
  it("does not recover review_unknown, and status GET does not perform recovery", async () => {
    const h = await fixture(); h.controls.failProvider = true;
    expect((await h.service.complete(h.owner, h.photo.id, signal())).state).toBe("review_unknown");
    expect((await h.create().complete(h.owner, h.photo.id, signal())).state).toBe("review_unknown");
    expect((await h.service.status(h.owner, h.photo.id)).state).toBe("review_unknown");
    expect(h.repository.readCompletedReview).not.toHaveBeenCalled(); expect(h.provider.review).toHaveBeenCalledOnce();
  });
  it("status alone leaves a recoverable reviewing photo unchanged", async () => {
    const h = await fixture(); await h.interrupt();
    expect((await h.service.status(h.owner, h.photo.id)).state).toBe("reviewing");
    expect(h.repository.readCompletedReview).not.toHaveBeenCalled(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it("rejects a mismatched completed dataId before transition or object writes", async () => {
    const h = await fixture(); await h.interrupt(); h.repository.readCompletedReview.mockResolvedValueOnce({ dataId: "f".repeat(64), decision: "allow" });
    await expect(h.create().complete(h.owner, h.photo.id, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_REVIEW_INVALID" });
    expect(h.repository.recordReview).toHaveBeenCalledOnce(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it.each(["foreign", "expired", "inactive", "revoked"] as const)("does not revive a %s photo", async condition => {
    const h = await fixture(); await h.interrupt();
    if (condition === "expired") h.controls.now += 3600001;
    if (condition === "inactive") h.controls.active = false;
    if (condition === "revoked") await h.service.revoke(h.owner, h.photo.id);
    await expect(h.create().complete(condition === "foreign" ? randomUUID() : h.owner, h.photo.id, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UNAVAILABLE" });
    expect(h.repository.readCompletedReview).not.toHaveBeenCalled(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it("keeps the original reviewing state when quarantine bytes no longer match the approved digest", async () => {
    const h = await fixture(); await h.interrupt(); h.objects.set(h.current().source.quarantineKey, Buffer.alloc(safetyPng.length));
    await expect(h.create().complete(h.owner, h.photo.id, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_CONTENT_INVALID" });
    expect(h.current().state).toBe("reviewing"); expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.provider.review).toHaveBeenCalledOnce();
  });
  it.each(["revoked", "expired", "inactive"] as const)("a %s photo after evidence lookup fails the original claim CAS before any approved write", async condition => {
    const h = await fixture(); await h.interrupt(); const lookup = h.repository.readCompletedReview.getMockImplementation()!;
    h.repository.readCompletedReview.mockImplementationOnce(async (source, token) => {
      const proof = await lookup(source, token);
      if (condition === "revoked") await h.service.revoke(h.owner, h.photo.id);
      if (condition === "expired") h.controls.now += 3600001;
      if (condition === "inactive") h.controls.active = false;
      return proof;
    });
    await expect(h.create().complete(h.owner, h.photo.id, signal())).rejects.toMatchObject({ code: "AI_PERSON_PHOTO_UNAVAILABLE" });
    expect(h.current().state).toBe(condition === "revoked" ? "revoked" : "reviewing"); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it("preserves reviewing when completed evidence cannot be read, with no fallback review call", async () => {
    const h = await fixture(); await h.interrupt(); h.repository.readCompletedReview.mockRejectedValueOnce(Error("Synthetic database read unavailable"));
    await expect(h.create().complete(h.owner, h.photo.id, signal())).rejects.toThrow("Synthetic database read unavailable");
    expect(h.current().state).toBe("reviewing"); expect(h.repository.recordReview).toHaveBeenCalledOnce();
    expect(h.provider.review).toHaveBeenCalledOnce(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it("aborting after completed evidence lookup does not transition or publish", async () => {
    const h = await fixture(); await h.interrupt(); const abort = new AbortController(), lookup = h.repository.readCompletedReview.getMockImplementation()!;
    h.repository.readCompletedReview.mockImplementationOnce(async (source, token) => { const proof = await lookup(source, token); abort.abort(); return proof; });
    await expect(h.create().complete(h.owner, h.photo.id, abort.signal)).rejects.toThrow();
    expect(h.repository.recordReview).toHaveBeenCalledOnce(); expect(h.current().state).toBe("reviewing"); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it("concurrent recovery grants only the winning original claim an approved object write", async () => {
    const h = await fixture(); await h.interrupt();
    const results = await Promise.allSettled([h.create().complete(h.owner, h.photo.id, signal()), h.create().complete(h.owner, h.photo.id, signal())]);
    expect(results.some(result => result.status === "fulfilled" && result.value.state === "available")).toBe(true);
    expect(h.current().state).toBe("available"); expect(h.storage.writeApproved).toHaveBeenCalledOnce(); expect(h.provider.review).toHaveBeenCalledOnce();
  });
  it("a lost recovered approved PUT reply uses the existing read-only publishing recovery", async () => {
    const h = await fixture(); await h.interrupt(); h.controls.loseApprovedReply = true;
    await expect(h.create().complete(h.owner, h.photo.id, signal())).rejects.toThrow("Synthetic conditional PUT response lost");
    expect(h.current().state).toBe("publishing"); h.controls.loseApprovedReply = false;
    expect((await h.create().complete(h.owner, h.photo.id, signal())).state).toBe("available");
    expect(h.storage.writeApproved).toHaveBeenCalledOnce(); expect(h.provider.review).toHaveBeenCalledOnce(); expect(h.journal.claim).toHaveBeenCalledOnce();
  });
});
