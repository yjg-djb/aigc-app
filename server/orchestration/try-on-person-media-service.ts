import { randomBytes, randomUUID } from "node:crypto";
import type { ImageValidator } from "../context/image-validation.ts";
import {
  captureBeginPersonPhoto, capturePersonPhotoSource, personPhotoBytes, personPhotoError, personPhotoFingerprint,
  personPhotoHash, personPhotoId, personPhotoKeys, personPhotoReviewInput, personPhotoSnapshot, personPhotoStatus,
  type PersonPhotoRecord, type PersonPhotoRepository, type PersonPhotoReview, type PersonPhotoSource, type PersonPhotoStorage,
} from "../context/try-on-person-media.ts";

export interface PersonPhotoOptions {
  /** Absent when the deployment has not enabled agent image validation (AGENT_APP_PERSON_PHOTO_IMAGE_VALIDATION). */
  readonly imageValidator?: ImageValidator;
  readonly retentionMs: number; readonly uploadTtlMs: number; readonly consentVersion: string;
  readonly readTtlMs?: number; readonly now?: () => number;
}
/** Every paid review is preceded by a durable one-time claim. Unknown replies
 * remain unavailable; this service never retries the provider automatically. */
export function createTryOnPersonMediaService(repository: PersonPhotoRepository, storage: PersonPhotoStorage,
  review: PersonPhotoReview, options: PersonPhotoOptions) {
  const now = options.now ?? Date.now, readTtl = options.readTtlMs ?? 60_000;
  const imageValidator = options.imageValidator;
  if ((imageValidator !== undefined && typeof imageValidator?.validate !== "function")
    || !Number.isSafeInteger(options.retentionMs) || options.retentionMs < 60_000 || options.retentionMs > 30 * 86400_000
    || !Number.isSafeInteger(options.uploadTtlMs) || options.uploadTtlMs < 1000 || options.uploadTtlMs > 900_000
    || options.uploadTtlMs > options.retentionMs || !Number.isSafeInteger(readTtl) || readTtl < 1000 || readTtl > 3600_000
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(options.consentVersion)) throw personPhotoError("AI_PERSON_PHOTO_CONFIG_INVALID", 500);
  function live(row: PersonPhotoRecord): PersonPhotoSource {
    const source = capturePersonPhotoSource(row.source);
    if (row.state === "revoked" || Date.parse(source.expiresAt) <= now()) throw personPhotoError();
    if (source.storageIdentity !== storage.storageIdentity) throw personPhotoError("AI_PERSON_PHOTO_STORAGE_CHANGED", 409);
    return source;
  }
  async function get(ownerId: string, id: string) { return repository.get(personPhotoId(ownerId), personPhotoId(id)); }
  async function read(source: PersonPhotoSource, quarantine: boolean, signal: AbortSignal) {
    signal.throwIfAborted();
    return personPhotoBytes(source, await storage.read(quarantine ? source.quarantineKey : source.objectKey,
      { maxBytes: source.byteLength, storageIdentity: source.storageIdentity, signal }));
  }
  async function authorize(ownerId: string, id: string) {
    const row = await get(ownerId, id), source = live(row);
    if (row.state !== "available") throw personPhotoError();
    return source;
  }
  async function checkedRead(authority: () => Promise<{ source: PersonPhotoSource; expiresAt: string }>, signal: AbortSignal) {
    const before = await authority(), bytes = await read(before.source, false, signal), after = await authority();
    signal.throwIfAborted();
    if (personPhotoSnapshot(before.source) !== personPhotoSnapshot(after.source) || before.expiresAt !== after.expiresAt
      || Date.parse(after.expiresAt) <= now()) throw personPhotoError();
    return { bytes, contentType: after.source.contentType, sha256: after.source.sha256, expiresAt: after.expiresAt };
  }
  async function validate(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal) {
    signal.throwIfAborted();
    if (!imageValidator) return; // Validation not enabled for this deployment; admission checks below still apply.
    await imageValidator.validate({ sha256: source.sha256, byteLength: source.byteLength, contentType: source.contentType }, bytes, signal);
    signal.throwIfAborted();
  }
  async function finishReview(source: PersonPhotoSource, token: string, dataId: string,
    decision: "allow" | "review" | "block", bytes: Uint8Array | null, signal: AbortSignal) {
    signal.throwIfAborted();
    // The original claim CAS is the final authority against another completer or revocation.
    const reviewed = await repository.recordReview(source, token, dataId, decision);
    if (reviewed.state !== "publishing") return personPhotoStatus(reviewed, now());
    live(reviewed); signal.throwIfAborted();
    if (!bytes) throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID", 502);
    await storage.writeApproved(source, bytes, signal);
    await read(source, false, signal); signal.throwIfAborted();
    return personPhotoStatus(await repository.publish(source), now());
  }
  return {
    async begin(ownerId: string, input: unknown) {
      const value = captureBeginPersonPhoto(input, options.consentVersion), id = randomUUID(), owner = personPhotoId(ownerId), at = now();
      const source = capturePersonPhotoSource({ id, ownerId: owner, idempotencyKey: value.idempotencyKey,
        requestFingerprint: personPhotoFingerprint(value), sha256: value.sha256, byteLength: value.byteLength, contentType: value.contentType,
        storageIdentity: storage.storageIdentity, ...personPhotoKeys(owner, id, value.sha256, value.contentType),
        createdAt: new Date(at).toISOString(), consentAcceptedAt: new Date(at).toISOString(),
        expiresAt: new Date(at + options.retentionMs).toISOString(), uploadExpiresAt: new Date(at + options.uploadTtlMs).toISOString(),
        consentVersion: options.consentVersion, consentPurpose: value.consent.purpose,
        reviewScopeHash: review.scopeHash, reviewPolicyVersion: review.policyVersion });
      return personPhotoStatus(await repository.begin(source), now());
    },
    async upload(ownerId: string, id: string, received: Uint8Array, signal: AbortSignal) {
      const row = await get(ownerId, id), source = live(row);
      if (row.state !== "uploading" || Date.parse(source.uploadExpiresAt) <= now()) throw personPhotoError("AI_PERSON_PHOTO_UPLOAD_CLOSED", 409);
      const bytes = personPhotoBytes(source, received); signal.throwIfAborted();
      await validate(source, bytes, signal);
      const admitted = await get(ownerId, id); live(admitted); signal.throwIfAborted();
      if (personPhotoSnapshot(admitted.source) !== personPhotoSnapshot(source) || admitted.state !== "uploading"
        || Date.parse(source.uploadExpiresAt) <= now()) throw personPhotoError("AI_PERSON_PHOTO_UPLOAD_CLOSED", 409);
      await storage.writeQuarantine(source, bytes, signal);
      await read(source, true, signal);
      const after = await get(ownerId, id); live(after); signal.throwIfAborted();
      if (personPhotoSnapshot(after.source) !== personPhotoSnapshot(source) || after.state !== "uploading") throw personPhotoError("AI_PERSON_PHOTO_UPLOAD_CLOSED", 409);
      return personPhotoStatus(after, now());
    },
    async complete(ownerId: string, id: string, signal: AbortSignal) {
      const row = await get(ownerId, id), source = live(row);
      if(repository.enqueueReview){
        if(row.state==="uploading"){
          if(Date.parse(source.uploadExpiresAt)<=now())throw personPhotoError("AI_PERSON_PHOTO_UPLOAD_CLOSED",409);
          if(source.reviewScopeHash!==review.scopeHash || source.reviewPolicyVersion!==review.policyVersion)throw personPhotoError("AI_PERSON_PHOTO_REVIEW_POLICY_CHANGED",409);
          const bytes=await read(source,true,signal);await validate(source,bytes,signal);signal.throwIfAborted();
        }
        if(["uploading","reviewing","publishing"].includes(row.state))
          return personPhotoStatus(await repository.enqueueReview(ownerId,id),now());
        return personPhotoStatus(row,now());
      }
      // A prior uncertain write can only be recovered by verified read-back,
      // never by another provider call or another publication PUT.
      if (row.state === "publishing") {
        const bytes = await read(source, false, signal); signal.throwIfAborted();
        await validate(source, bytes, signal);
        return personPhotoStatus(await repository.publish(source), now());
      }
      if (row.state === "reviewing") {
        signal.throwIfAborted();
        if (!row.claimToken) throw personPhotoError("AI_PERSON_PHOTO_BINDING_INVALID", 409);
        const completed = await repository.readCompletedReview(source, row.claimToken);
        signal.throwIfAborted();
        if (!completed) return personPhotoStatus(await get(ownerId, id), now());
        const input = personPhotoReviewInput(source);
        if (completed.dataId !== input.dataId || !["allow", "review", "block"].includes(completed.decision))
          throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID", 502);
        const bytes = completed.decision === "allow" ? await read(source, true, signal) : null;
        if (bytes) await validate(source, bytes, signal);
        return finishReview(source, row.claimToken, completed.dataId, completed.decision, bytes, signal);
      }
      if (row.state !== "uploading") return personPhotoStatus(row, now());
      if (Date.parse(source.uploadExpiresAt) <= now()) throw personPhotoError("AI_PERSON_PHOTO_UPLOAD_CLOSED", 409);
      if (source.reviewScopeHash !== review.scopeHash || source.reviewPolicyVersion !== review.policyVersion)
        throw personPhotoError("AI_PERSON_PHOTO_REVIEW_POLICY_CHANGED", 409);
      const bytes = await read(source, true, signal), token = randomUUID(); signal.throwIfAborted();
      await validate(source, bytes, signal);
      if (!await repository.claimReview(source, token)) return personPhotoStatus(await get(ownerId, id), now());
      const input = personPhotoReviewInput(source);
      let result;
      try {
        result = await review.reviewPersonal(input, bytes, signal);
        if (!result || result.sha256 !== source.sha256 || result.policyVersion !== source.reviewPolicyVersion
          || !["allow", "review", "block"].includes(result.decision) || typeof result.reviewId !== "string" || !result.reviewId || result.reviewId.length > 256)
          throw personPhotoError("AI_PERSON_PHOTO_REVIEW_INVALID", 502);
      } catch {
        await repository.reviewUnknown(source, token);
        return personPhotoStatus(await get(ownerId, id), now());
      }
      return finishReview(source, token, input.dataId, result.decision, bytes, signal);
    },
    async status(ownerId: string, id: string) { return personPhotoStatus(await get(ownerId, id), now()); },
    authorize,
    async readAuthorized(ownerId: string, id: string, signal: AbortSignal) {
      return checkedRead(async () => { const source = await authorize(ownerId, id); return { source, expiresAt: source.expiresAt }; }, signal);
    },
    async issueReadGrant(ownerId: string, id: string) {
      const source = await authorize(ownerId, id), token = randomBytes(32).toString("base64url");
      const expiresAt = new Date(Math.min(Date.parse(source.expiresAt), now() + readTtl)).toISOString();
      await repository.createReadGrant(source.ownerId, source.id, personPhotoHash(token), expiresAt);
      return { token, expiresAt, sha256: source.sha256, contentType: source.contentType };
    },
    async readGrant(token: string, signal: AbortSignal) {
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) throw personPhotoError();
      return checkedRead(async () => {
        const grant = await repository.authorizeReadGrant(personPhotoHash(token));
        if (grant.source.storageIdentity !== storage.storageIdentity) throw personPhotoError();
        return grant;
      }, signal);
    },
    async revoke(ownerId: string, id: string) { return personPhotoStatus(await repository.revoke(personPhotoId(ownerId), personPhotoId(id)), now()); },
    async cleanupNext(signal: AbortSignal) {
      signal.throwIfAborted(); const claim = await repository.claimCleanup(); if (!claim) return false;
      const source = capturePersonPhotoSource(claim.source);
      for (const key of [source.quarantineKey, source.objectKey]) {
        const result = await storage.remove(key, signal, source.storageIdentity);
        if (result.objectKey !== key || result.outcome !== "absence_observed") throw personPhotoError("AI_PERSON_PHOTO_DELETE_UNCONFIRMED", 503);
      }
      await repository.finishCleanup(source, claim.token); return true;
    },
  };
}
