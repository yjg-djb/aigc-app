// @vitest-environment node
import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { ImageValidator } from "../../server/context/image-validation.ts";
import { personPhotoError, personPhotoHash, personPhotoReviewInput, type PersonPhotoRecord, type PersonPhotoRepository,
  type PersonPhotoReview, type PersonPhotoStorage } from "../../server/context/try-on-person-media.ts";
import { createTryOnPersonMediaService } from "../../server/orchestration/try-on-person-media-service.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
import { syntheticPersonPhotoImageValidator } from "../fixtures/person-photo-image-validator.ts";

const signal = () => new AbortController().signal;
const unexpected = async (): Promise<never> => { throw Error("UNEXPECTED_IMAGE_VALIDATION_FIXTURE_OPERATION"); };
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(yes => { resolve = yes; }); return { promise, resolve }; };

async function fixture() {
  const owner = randomUUID(), objects = new Map<string, Uint8Array>();
  let row: PersonPhotoRecord | null = null;
  const controls = { now: Date.now(), active: true };
  const current = () => { if (!row) throw Error("NO_PHOTO"); return row; };
  const repository = {
    begin: vi.fn<PersonPhotoRepository["begin"]>(async source => {
      row = { source, state: "uploading", claimToken: null, reviewDataId: null, reviewDecision: null, revokedAt: null, lastAbsenceAt: null }; return row;
    }),
    get: vi.fn<PersonPhotoRepository["get"]>(async (actor, id) => {
      if (!controls.active || actor !== owner || id !== current().source.id) throw personPhotoError(); return current();
    }),
    claimReview: vi.fn<PersonPhotoRepository["claimReview"]>(async (_source, token) => {
      if (!controls.active || current().state !== "uploading" || Date.parse(current().source.uploadExpiresAt) <= controls.now
        || Date.parse(current().source.expiresAt) <= controls.now) return false;
      row = { ...current(), state: "reviewing", claimToken: token }; return true;
    }),
    readCompletedReview: vi.fn<PersonPhotoRepository["readCompletedReview"]>(async source => ({ dataId: personPhotoReviewInput(source).dataId, decision: "allow" })),
    recordReview: vi.fn<PersonPhotoRepository["recordReview"]>(async (_source, token, dataId, decision) => {
      if (!controls.active || current().state !== "reviewing" || current().claimToken !== token || Date.parse(current().source.expiresAt) <= controls.now) throw personPhotoError();
      row = { ...current(), state: decision === "allow" ? "publishing" : "rejected", reviewDataId: dataId, reviewDecision: decision }; return row;
    }),
    reviewUnknown: vi.fn<PersonPhotoRepository["reviewUnknown"]>(async () => { row = { ...current(), state: "review_unknown" }; }),
    publish: vi.fn<PersonPhotoRepository["publish"]>(async () => {
      if (!controls.active || current().state !== "publishing" || Date.parse(current().source.expiresAt) <= controls.now) throw personPhotoError();
      row = { ...current(), state: "available" }; return row;
    }),
    revoke: vi.fn<PersonPhotoRepository["revoke"]>(async () => { row = { ...current(), state: "revoked", revokedAt: new Date(controls.now).toISOString() }; return row; }),
    claimCleanup: unexpected, finishCleanup: unexpected, createReadGrant: unexpected, authorizeReadGrant: unexpected,
  } satisfies PersonPhotoRepository;
  const storage = {
    storageIdentity: "s3-v1:" + "b".repeat(64),
    read: vi.fn<PersonPhotoStorage["read"]>(async key => { const bytes = objects.get(key); if (!bytes) throw Error("NO_OBJECT"); return Buffer.from(bytes); }),
    writeQuarantine: vi.fn<PersonPhotoStorage["writeQuarantine"]>(async (source, bytes) => { objects.set(source.quarantineKey, Buffer.from(bytes)); }),
    writeApproved: vi.fn<PersonPhotoStorage["writeApproved"]>(async (source, bytes) => { objects.set(source.objectKey, Buffer.from(bytes)); }),
    remove: unexpected,
  } satisfies PersonPhotoStorage;
  const review = { scopeHash: "a".repeat(64), policyVersion: "synthetic-v1",
    reviewPersonal: vi.fn<PersonPhotoReview["reviewPersonal"]>(async input => ({ decision: "allow", sha256: input.sha256, policyVersion: input.policyVersion, reviewId: "synthetic-review" })),
  } satisfies PersonPhotoReview;
  const imageValidator = { validate: vi.fn<ImageValidator["validate"]>(syntheticPersonPhotoImageValidator.validate) };
  const options = { retentionMs: 3600000, uploadTtlMs: 300000, consentVersion: "synthetic-v1", now: () => controls.now, imageValidator };
  const service = createTryOnPersonMediaService(repository, storage, review, options);
  const photo = await service.begin(owner, { idempotencyKey: randomUUID(), sha256: personPhotoHash(safetyPng), byteLength: safetyPng.length,
    contentType: "image/png", consent: { accepted: true, version: "synthetic-v1", purpose: "personal_try_on" } });
  const upload = () => service.upload(owner, photo.id, safetyPng, signal());
  const complete = (abort = signal()) => service.complete(owner, photo.id, abort);
  return { owner, photo, options, repository, storage, review, imageValidator, service, current, controls, objects, upload, complete,
    state(value: PersonPhotoRecord["state"]) { row = { ...current(), state: value, claimToken: value === "uploading" ? null : randomUUID() }; } };
}

describe("personal photo requires full decoding before durable effects", () => {
  it("rejects a malformed validator capability; absence means the deployment has not enabled agent validation", async () => {
    const h = await fixture();
    expect(() => Reflect.apply(createTryOnPersonMediaService, undefined, [h.repository, h.storage, h.review, { ...h.options, imageValidator: { validate: "no" } }]))
      .toThrowError(expect.objectContaining({ code: "AI_PERSON_PHOTO_CONFIG_INVALID" }));
    expect(() => Reflect.apply(createTryOnPersonMediaService, undefined, [h.repository, h.storage, h.review, { ...h.options, imageValidator: undefined }])).not.toThrow();
  });
  it("validates the original bytes before quarantine and again before the one-time review claim", async () => {
    const h = await fixture(); await h.upload(); expect(h.imageValidator.validate).toHaveBeenCalledOnce();
    expect(h.imageValidator.validate.mock.invocationCallOrder[0]).toBeLessThan(h.storage.writeQuarantine.mock.invocationCallOrder[0]!);
    expect((await h.complete()).state).toBe("available"); expect(h.imageValidator.validate).toHaveBeenCalledTimes(2);
    expect(h.imageValidator.validate.mock.invocationCallOrder[1]).toBeLessThan(h.repository.claimReview.mock.invocationCallOrder[0]!);
    expect(h.imageValidator.validate).toHaveBeenNthCalledWith(2, { sha256: h.current().source.sha256, byteLength: safetyPng.length, contentType: "image/png" }, safetyPng, expect.any(AbortSignal));
    expect(h.review.reviewPersonal).toHaveBeenCalledOnce(); expect(h.storage.writeApproved).toHaveBeenCalledOnce();
  });
  it.each(["invalid", "unavailable", "timeout"])("does not quarantine an image when validation is %s", async kind => {
    const h = await fixture(), failure = Error(`VALIDATION_${kind}`); h.imageValidator.validate.mockRejectedValueOnce(failure);
    await expect(h.upload()).rejects.toBe(failure);
    expect(h.storage.writeQuarantine).not.toHaveBeenCalled(); expect(h.repository.claimReview).not.toHaveBeenCalled();
    expect(h.review.reviewPersonal).not.toHaveBeenCalled(); expect(h.current().state).toBe("uploading");
  });
  it("retains an immutable original byte snapshot while validation is pending", async () => {
    const h = await fixture(), wait = deferred(), entered = deferred();
    h.imageValidator.validate.mockImplementationOnce(async () => { entered.resolve(); await wait.promise; });
    const bytes = Buffer.from(safetyPng), pending = h.service.upload(h.owner, h.photo.id, bytes, signal());
    await entered.promise; bytes.fill(0); wait.resolve(); await pending;
    expect(h.storage.writeQuarantine.mock.calls[0]?.[1]).toEqual(safetyPng);
  });
  it.each(["abort", "revoke", "expired-upload"] as const)("rechecks %s after slow upload validation before writing quarantine", async event => {
    const h = await fixture(), wait = deferred(), entered = deferred(), abort = new AbortController();
    h.imageValidator.validate.mockImplementationOnce(async () => { entered.resolve(); await wait.promise; });
    const pending = h.service.upload(h.owner, h.photo.id, safetyPng, abort.signal); await entered.promise;
    if (event === "abort") abort.abort(); else if (event === "revoke") await h.repository.revoke(h.owner, h.photo.id); else h.controls.now = Date.parse(h.current().source.uploadExpiresAt) + 1;
    wait.resolve(); await expect(pending).rejects.toThrow(); expect(h.storage.writeQuarantine).not.toHaveBeenCalled();
    expect(h.repository.claimReview).not.toHaveBeenCalled(); expect(h.review.reviewPersonal).not.toHaveBeenCalled();
  });
  it("cannot reserve or send moderation for bytes rejected during completion validation", async () => {
    const h = await fixture(); await h.upload(); h.imageValidator.validate.mockRejectedValueOnce(Error("DECODE_REFUSED"));
    await expect(h.complete()).rejects.toThrow("DECODE_REFUSED");
    expect(h.repository.claimReview).not.toHaveBeenCalled(); expect(h.review.reviewPersonal).not.toHaveBeenCalled();
    expect(h.repository.reviewUnknown).not.toHaveBeenCalled(); expect(h.current().state).toBe("uploading");
  });
  it("does not claim review when the request is aborted during completion validation", async () => {
    const h = await fixture(); await h.upload(); const wait = deferred(), entered = deferred(), abort = new AbortController();
    h.imageValidator.validate.mockImplementationOnce(async () => { entered.resolve(); await wait.promise; });
    const pending = h.complete(abort.signal); await entered.promise; abort.abort(); wait.resolve();
    await expect(pending).rejects.toThrow(); expect(h.repository.claimReview).not.toHaveBeenCalled(); expect(h.review.reviewPersonal).not.toHaveBeenCalled();
  });
  it.each(["revoke", "expire-upload"] as const)("preserves the repository claim gate after %s during completion decoding", async event => {
    const h = await fixture(); await h.upload(); const wait = deferred(), entered = deferred();
    h.imageValidator.validate.mockImplementationOnce(async () => { entered.resolve(); await wait.promise; });
    const pending = h.complete(); await entered.promise;
    if (event === "revoke") await h.repository.revoke(h.owner, h.photo.id);
    else h.controls.now = Date.parse(h.current().source.uploadExpiresAt) + 1;
    wait.resolve(); const result = await pending;
    expect(result.state).toBe(event === "revoke" ? "revoked" : "uploading");
    expect(h.review.reviewPersonal).not.toHaveBeenCalled(); expect(h.repository.recordReview).not.toHaveBeenCalled();
    expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.repository.reviewUnknown).not.toHaveBeenCalled();
  });
  it("validates original quarantine on recovered allow before original-token CAS and publication", async () => {
    const h = await fixture(); await h.upload(); h.state("reviewing"); const token = h.current().claimToken;
    expect((await h.complete()).state).toBe("available");
    expect(h.imageValidator.validate).toHaveBeenCalledTimes(2);
    expect(h.imageValidator.validate.mock.invocationCallOrder[1]).toBeLessThan(h.repository.recordReview.mock.invocationCallOrder[0]!);
    expect(h.repository.recordReview.mock.calls[0]?.[1]).toBe(token); expect(h.review.reviewPersonal).not.toHaveBeenCalled();
  });
  it("retains reviewing when recovered allow bytes cannot be fully decoded", async () => {
    const h = await fixture(); await h.upload(); h.state("reviewing"); h.imageValidator.validate.mockRejectedValueOnce(Error("DECODE_REFUSED"));
    await expect(h.complete()).rejects.toThrow("DECODE_REFUSED");
    expect(h.current().state).toBe("reviewing"); expect(h.repository.recordReview).not.toHaveBeenCalled(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
    expect(h.review.reviewPersonal).not.toHaveBeenCalled(); expect(h.repository.reviewUnknown).not.toHaveBeenCalled();
  });
  it.each(["abort", "revoke", "expire"] as const)("cannot publish recovered allow after %s during decoding", async event => {
    const h = await fixture(); await h.upload(); h.state("reviewing");
    const wait = deferred(), entered = deferred(), abort = new AbortController();
    h.imageValidator.validate.mockImplementationOnce(async () => { entered.resolve(); await wait.promise; });
    const pending = h.complete(abort.signal); await entered.promise;
    if (event === "abort") abort.abort(); else if (event === "revoke") await h.repository.revoke(h.owner, h.photo.id);
    else h.controls.now = Date.parse(h.current().source.expiresAt) + 1;
    wait.resolve(); await expect(pending).rejects.toThrow();
    expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.repository.publish).not.toHaveBeenCalled();
    expect(h.review.reviewPersonal).not.toHaveBeenCalled(); expect(h.repository.reviewUnknown).not.toHaveBeenCalled();
    if (event === "abort") expect(h.repository.recordReview).not.toHaveBeenCalled();
  });
  it.each(["review", "block"] as const)("keeps committed %s rejecting without requiring image availability or decode", async decision => {
    const h = await fixture(); h.state("reviewing");
    h.repository.readCompletedReview.mockResolvedValueOnce({ dataId: personPhotoReviewInput(h.current().source).dataId, decision });
    expect((await h.complete()).state).toBe("rejected");
    expect(h.imageValidator.validate).not.toHaveBeenCalled(); expect(h.storage.read).not.toHaveBeenCalled(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it("validates approved readback before publishing recovery without another PUT or moderation", async () => {
    const h = await fixture(); h.state("publishing"); h.objects.set(h.current().source.objectKey, safetyPng);
    expect((await h.complete()).state).toBe("available");
    expect(h.imageValidator.validate).toHaveBeenCalledOnce();
    expect(h.imageValidator.validate.mock.invocationCallOrder[0]).toBeLessThan(h.repository.publish.mock.invocationCallOrder[0]!);
    expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.review.reviewPersonal).not.toHaveBeenCalled();
  });
  it("does not publish approved bytes when the required decoder is unavailable", async () => {
    const h = await fixture(); h.state("publishing"); h.objects.set(h.current().source.objectKey, safetyPng);
    h.imageValidator.validate.mockRejectedValueOnce(Error("DECODER_UNAVAILABLE"));
    await expect(h.complete()).rejects.toThrow("DECODER_UNAVAILABLE"); expect(h.current().state).toBe("publishing");
    expect(h.repository.publish).not.toHaveBeenCalled(); expect(h.storage.writeApproved).not.toHaveBeenCalled();
  });
  it.each(["abort", "revoke", "expire"] as const)("cannot publish approved readback after %s during decoding", async event => {
    const h = await fixture(); h.state("publishing"); h.objects.set(h.current().source.objectKey, safetyPng);
    const wait = deferred(), entered = deferred(), abort = new AbortController();
    h.imageValidator.validate.mockImplementationOnce(async () => { entered.resolve(); await wait.promise; });
    const pending = h.complete(abort.signal); await entered.promise;
    if (event === "abort") abort.abort(); else if (event === "revoke") await h.repository.revoke(h.owner, h.photo.id);
    else h.controls.now = Date.parse(h.current().source.expiresAt) + 1;
    wait.resolve(); await expect(pending).rejects.toThrow();
    expect(h.storage.writeApproved).not.toHaveBeenCalled(); expect(h.review.reviewPersonal).not.toHaveBeenCalled();
    expect(h.current().state).not.toBe("available");
    if (event === "abort") expect(h.repository.publish).not.toHaveBeenCalled();
  });
  it("does not add decoding to an already available authorized read", async () => {
    const h = await fixture(); h.state("available"); h.objects.set(h.current().source.objectKey, safetyPng);
    h.imageValidator.validate.mockRejectedValue(Error("DECODER_OFFLINE"));
    expect((await h.service.readAuthorized(h.owner, h.photo.id, signal())).bytes).toEqual(safetyPng);
    expect(h.imageValidator.validate).not.toHaveBeenCalled(); expect((await h.complete()).state).toBe("available");
  });
});
