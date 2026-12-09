import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { privateResultId, privateResultTypes, type PrivateResultReader } from "./ai-private-result.ts";
import { requirePrivateStorageIdentity } from "./ai-private-storage-identity.ts";
import type { SafetyDecision } from "./agent-safety-review.ts";

export const PERSON_PHOTO_MAX_BYTES = 7_000_000;
export const PERSON_PHOTO_PURPOSE = "personal_try_on" as const;
export type PersonPhotoState = "uploading" | "reviewing" | "review_unknown" | "rejected" | "publishing" | "available" | "revoked";
export interface BeginPersonPhoto {
  readonly idempotencyKey: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly contentType: keyof typeof privateResultTypes;
  readonly consent: { readonly accepted: true; readonly version: string; readonly purpose: typeof PERSON_PHOTO_PURPOSE };
}
export interface PersonPhotoSource {
  readonly id: string; readonly ownerId: string; readonly idempotencyKey: string; readonly requestFingerprint: string;
  readonly sha256: string; readonly byteLength: number; readonly contentType: keyof typeof privateResultTypes;
  readonly storageIdentity: string; readonly objectKey: string; readonly quarantineKey: string;
  readonly createdAt: string; readonly expiresAt: string; readonly uploadExpiresAt: string;
  readonly consentVersion: string; readonly consentPurpose: typeof PERSON_PHOTO_PURPOSE; readonly consentAcceptedAt: string;
  readonly reviewScopeHash: string; readonly reviewPolicyVersion: string;
}
export interface PersonPhotoRecord {
  readonly source: PersonPhotoSource; readonly state: PersonPhotoState;
  readonly reviewDataId: string | null; readonly reviewDecision: SafetyDecision["decision"] | null;
  readonly claimToken: string | null; readonly revokedAt: string | null; readonly lastAbsenceAt: string | null;
}
export interface PersonPhotoStatus {
  readonly id: string; readonly state: PersonPhotoState | "expired"; readonly contentType: PersonPhotoSource["contentType"];
  readonly byteLength: number; readonly expiresAt: string; readonly uploadExpiresAt: string;
  readonly consentVersion: string; readonly purpose: typeof PERSON_PHOTO_PURPOSE; readonly deletionPending: boolean;
}
export interface PersonPhotoReviewInput {
  readonly dataId: string; readonly scopeHash: string; readonly inputSha256: string;
  readonly purpose: "personal_photo"; readonly sha256: string; readonly policyVersion: string;
}
/** Implement through the existing durable review journal and finite allowance.
 * A provider response without its committed matching journal row is insufficient.
 */
export interface PersonPhotoReview {
  readonly scopeHash: string; readonly policyVersion: string;
  reviewPersonal(input: PersonPhotoReviewInput, bytes: Uint8Array, signal: AbortSignal): Promise<SafetyDecision>;
}
/** Writes must be private and conditional: an existing object may only be
 * accepted after reading and verifying identical bytes; never overwrite it.
 */
export interface PersonPhotoStorage extends PrivateResultReader {
  readonly storageIdentity: string;
  writeQuarantine(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  writeApproved(source: PersonPhotoSource, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  remove(key: string, signal: AbortSignal, storageIdentity: string): Promise<{ readonly objectKey: string; readonly outcome: "absence_observed" }>;
}
export interface PersonPhotoRepository {
  begin(source: PersonPhotoSource): Promise<PersonPhotoRecord>;
  get(ownerId: string, id: string): Promise<PersonPhotoRecord>;
  enqueueReview?(ownerId:string,id:string):Promise<PersonPhotoRecord>;
  claimReview(source: PersonPhotoSource, token: string): Promise<boolean>;
  /** Read only the exact original completed journal entry; never claim or dispatch a review. */
  readCompletedReview(source: PersonPhotoSource, token: string): Promise<{ readonly dataId: string; readonly decision: SafetyDecision["decision"] } | null>;
  recordReview(source: PersonPhotoSource, token: string, dataId: string, decision: SafetyDecision["decision"]): Promise<PersonPhotoRecord>;
  reviewUnknown(source: PersonPhotoSource, token: string): Promise<void>;
  publish(source: PersonPhotoSource): Promise<PersonPhotoRecord>;
  revoke(ownerId: string, id: string): Promise<PersonPhotoRecord>;
  claimCleanup(): Promise<{ readonly source: PersonPhotoSource; readonly token: string } | null>;
  finishCleanup(source: PersonPhotoSource, token: string): Promise<void>;
  createReadGrant(ownerId: string, id: string, tokenSha256: string, expiresAt: string): Promise<void>;
  authorizeReadGrant(tokenSha256: string): Promise<{ readonly source: PersonPhotoSource; readonly expiresAt: string }>;
}
export class PersonPhotoError extends Error {
  readonly expose = true;
  readonly code: string; readonly statusCode: number;
  constructor(code: string, statusCode: number) {
    super("本人照片暂不可用，请查看照片状态后重试。");
    this.code = code; this.statusCode = statusCode;
  }
}
export const personPhotoError = (code = "AI_PERSON_PHOTO_UNAVAILABLE", status = 404) => new PersonPhotoError(code, status);
export const personPhotoHash = (raw: Uint8Array | string) => createHash("sha256").update(raw).digest("hex");
const invalid = () => personPhotoError("AI_PERSON_PHOTO_INPUT_INVALID", 400);
export function personPhotoId(value: unknown) {
  try { return privateResultId(value); } catch { throw invalid(); }
}
function record(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length
    || Object.keys(value).some(key => !keys.includes(key))) throw invalid();
  return value as Record<string, unknown>;
}
export function captureBeginPersonPhoto(value: unknown, consentVersion: string): BeginPersonPhoto {
  const raw = record(value, ["idempotencyKey", "sha256", "byteLength", "contentType", "consent"]);
  const consent = record(raw.consent, ["accepted", "version", "purpose"]);
  if (consent.accepted !== true || consent.version !== consentVersion || consent.purpose !== PERSON_PHOTO_PURPOSE
    || typeof raw.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(raw.sha256)
    || !Number.isSafeInteger(raw.byteLength) || Number(raw.byteLength) < 16 || Number(raw.byteLength) > PERSON_PHOTO_MAX_BYTES
    || typeof raw.contentType !== "string" || !Object.hasOwn(privateResultTypes, raw.contentType)) throw invalid();
  return Object.freeze({ idempotencyKey: personPhotoId(raw.idempotencyKey), sha256: raw.sha256,
    byteLength: Number(raw.byteLength), contentType: raw.contentType as BeginPersonPhoto["contentType"],
    consent: Object.freeze({ accepted: true, version: consentVersion, purpose: PERSON_PHOTO_PURPOSE }) });
}
export function personPhotoFingerprint(input: BeginPersonPhoto): string {
  return personPhotoHash(JSON.stringify({ sha256: input.sha256, byteLength: input.byteLength,
    contentType: input.contentType, consent: input.consent }));
}
export function personPhotoKeys(ownerId: string, id: string, sha256: string, contentType: PersonPhotoSource["contentType"]) {
  const suffix = `${personPhotoId(ownerId)}/${personPhotoId(id)}/${sha256}.${privateResultTypes[contentType]}`;
  if (!/^[a-f0-9]{64}$/u.test(sha256) || !Object.hasOwn(privateResultTypes, contentType)) throw invalid();
  return { objectKey: `personal-models/${suffix}`, quarantineKey: `personal-model-quarantine/${suffix}` };
}
/** Stable immutable authority, independent of state or provider response timing. */
export function capturePersonPhotoSource(value: PersonPhotoSource): PersonPhotoSource {
  personPhotoId(value.id); personPhotoId(value.ownerId);
  const input = captureBeginPersonPhoto({ idempotencyKey: value.idempotencyKey, sha256: value.sha256,
    byteLength: value.byteLength, contentType: value.contentType,
    consent: { accepted: true, version: value.consentVersion, purpose: value.consentPurpose } }, value.consentVersion);
  const keys = personPhotoKeys(value.ownerId, value.id, value.sha256, value.contentType);
  if (value.requestFingerprint !== personPhotoFingerprint(input) || value.objectKey !== keys.objectKey || value.quarantineKey !== keys.quarantineKey
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.consentVersion)
    || !/^[a-f0-9]{64}$/u.test(value.reviewScopeHash)
    || typeof value.reviewPolicyVersion !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.reviewPolicyVersion)) throw invalid();
  for (const date of [value.createdAt, value.expiresAt, value.uploadExpiresAt, value.consentAcceptedAt]) {
    if (typeof date !== "string" || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString() !== date) throw invalid();
  }
  if (value.createdAt !== value.consentAcceptedAt || Date.parse(value.expiresAt) <= Date.parse(value.createdAt)
    || Date.parse(value.uploadExpiresAt) <= Date.parse(value.createdAt) || Date.parse(value.uploadExpiresAt) > Date.parse(value.expiresAt)) throw invalid();
  requirePrivateStorageIdentity(value.storageIdentity);
  return Object.freeze({ id: value.id, ownerId: value.ownerId, idempotencyKey: value.idempotencyKey,
    requestFingerprint: value.requestFingerprint, sha256: value.sha256, byteLength: value.byteLength, contentType: value.contentType,
    storageIdentity: value.storageIdentity, ...keys, createdAt: value.createdAt, expiresAt: value.expiresAt,
    uploadExpiresAt: value.uploadExpiresAt, consentVersion: value.consentVersion, consentPurpose: PERSON_PHOTO_PURPOSE,
    consentAcceptedAt: value.consentAcceptedAt, reviewScopeHash: value.reviewScopeHash, reviewPolicyVersion: value.reviewPolicyVersion });
}
export const personPhotoSnapshot = (source: PersonPhotoSource) => JSON.stringify(capturePersonPhotoSource(source));
export function personPhotoReviewInput(source: PersonPhotoSource): PersonPhotoReviewInput {
  const captured = capturePersonPhotoSource(source);
  return Object.freeze({ dataId: personPhotoHash(JSON.stringify({ scopeHash: captured.reviewScopeHash,
    personPhotoId: captured.id, ownerId: captured.ownerId })), scopeHash: captured.reviewScopeHash,
    inputSha256: personPhotoHash(personPhotoSnapshot(captured)), purpose: "personal_photo", sha256: captured.sha256,
    policyVersion: captured.reviewPolicyVersion });
}
export function personPhotoBytes(source: PersonPhotoSource, received: Uint8Array): Uint8Array {
  if (!isUint8Array(received) || received.byteLength !== source.byteLength) throw personPhotoError("AI_PERSON_PHOTO_CONTENT_INVALID", 422);
  const bytes = Buffer.from(received);
  const signature = source.contentType === "image/png" ? bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : source.contentType === "image/jpeg" ? bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
  if (!signature || personPhotoHash(bytes) !== source.sha256) throw personPhotoError("AI_PERSON_PHOTO_CONTENT_INVALID", 422);
  return bytes;
}
export function personPhotoStatus(row: PersonPhotoRecord, now = Date.now()): PersonPhotoStatus {
  return Object.freeze({ id: row.source.id, state: row.state === "revoked" ? "revoked" : Date.parse(row.source.expiresAt) <= now ? "expired" : row.state,
    contentType: row.source.contentType, byteLength: row.source.byteLength, expiresAt: row.source.expiresAt,
    uploadExpiresAt: row.source.uploadExpiresAt, consentVersion: row.source.consentVersion,
    purpose: PERSON_PHOTO_PURPOSE, deletionPending: row.state === "revoked" && row.lastAbsenceAt === null });
}

export interface PersonPhotoReviewLeaseAuthority {
  readonly source: PersonPhotoSource;
  readonly lease: string;
}

const personPhotoReviewLeaseContext = new AsyncLocalStorage<PersonPhotoReviewLeaseAuthority>();

export function withPersonPhotoReviewLease<T>(source: PersonPhotoSource, lease: string, work: () => Promise<T>): Promise<T> {
  return personPhotoReviewLeaseContext.run({ source: capturePersonPhotoSource(source), lease }, work);
}

export function getPersonPhotoReviewLease(): PersonPhotoReviewLeaseAuthority | undefined {
  return personPhotoReviewLeaseContext.getStore();
}

export interface PersonPhotoRuntimeRepository {
  claim(): Promise<{ readonly source: PersonPhotoSource; readonly lease: string; readonly phase: "review" | "publishing" } | null>;
  decision(source: PersonPhotoSource, lease: string): Promise<"allow" | "review" | "block" | null>;
  startWrite(source: PersonPhotoSource, lease: string): Promise<boolean>;
  published(source: PersonPhotoSource, lease: string): Promise<void>;
  unknown(source: PersonPhotoSource, lease: string): Promise<void>;
  retry(source: PersonPhotoSource, lease: string): Promise<void>;
}
