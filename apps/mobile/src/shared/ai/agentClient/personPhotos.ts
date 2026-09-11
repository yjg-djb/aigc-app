import type { AgentAppTransport } from "./types.ts";
import { boolean, choice, hash, integer, invalid, record, timestamp, uuid } from "./validation.ts";
import { decodeImagePreview } from "./images.ts";

export const personalPhotoConsentVersion = "personal-try-on-v1";
export const personalPhotoStates = ["uploading", "reviewing", "review_unknown", "rejected", "publishing", "available", "revoked", "expired"] as const;
export interface PersonalPhotoInput {
  readonly idempotencyKey: string; readonly sha256: string; readonly byteLength: number;
  readonly contentType: "image/png" | "image/jpeg" | "image/webp";
  readonly consent: { readonly accepted: true; readonly version: typeof personalPhotoConsentVersion; readonly purpose: "personal_try_on" };
}
export function decodePersonalPhoto(value: unknown) {
  const raw = record(value, ["id", "state", "contentType", "byteLength", "expiresAt", "uploadExpiresAt", "consentVersion", "purpose", "deletionPending"]);
  if (raw.consentVersion !== personalPhotoConsentVersion || raw.purpose !== "personal_try_on") return invalid();
  return Object.freeze({ id: uuid(raw.id), state: choice(raw.state, personalPhotoStates), contentType: choice(raw.contentType, ["image/png", "image/jpeg", "image/webp"]),
    byteLength: integer(raw.byteLength, 16, 7000000), expiresAt: timestamp(raw.expiresAt), uploadExpiresAt: timestamp(raw.uploadExpiresAt),
    consentVersion: personalPhotoConsentVersion, purpose: "personal_try_on" as const, deletionPending: boolean(raw.deletionPending) });
}
export type PersonalPhoto = ReturnType<typeof decodePersonalPhoto>;
export function createPersonalPhotoClient(transport: AgentAppTransport, fence: () => void) {
  const root = "/api/ai/try-on/person-photos";
  async function request(id: string | null, action: "status" | "begin" | "upload" | "complete" | "revoke", input?: PersonalPhotoInput,
    upload?: { bytes: Uint8Array; contentType: PersonalPhotoInput["contentType"] }, signal?: AbortSignal) {
    fence();
    const key = input ? uuid(input.idempotencyKey) : id === null ? invalid() : uuid(id);
    const path = action === "begin" ? root : `${root}/${key}${action === "status" ? "" : `/${action}`}`;
    const response = await transport.requestWithMetadata<unknown>(path, { method: action === "status" ? "GET" : "POST", auth: "required",
      replayPolicy: action === "status" ? "safe-read" : "never", assertSessionBinding: fence, signal,
      ...(action === "status" ? {} : { idempotencyKey: key }), ...(upload ? { photoUpload: upload } : action === "status" ? {} : { body: input ?? {} }) })
      .catch(error => { fence(); throw error; });
    fence(); if (response.status !== 200) return invalid();
    const photo = decodePersonalPhoto(response.data); if (id !== null && photo.id !== id) return invalid(); return photo;
  }
  return {
    begin(value: PersonalPhotoInput, signal?: AbortSignal) {
      const raw = record(value, ["idempotencyKey", "sha256", "byteLength", "contentType", "consent"]), consent = record(raw.consent, ["accepted", "version", "purpose"]);
      if (consent.accepted !== true || consent.version !== personalPhotoConsentVersion || consent.purpose !== "personal_try_on") return invalid();
      const input: PersonalPhotoInput = { idempotencyKey: uuid(raw.idempotencyKey), sha256: hash(raw.sha256), byteLength: integer(raw.byteLength, 16, 7000000),
        contentType: choice(raw.contentType, ["image/png", "image/jpeg", "image/webp"]), consent: { accepted: true, version: personalPhotoConsentVersion, purpose: "personal_try_on" } };
      return request(null, "begin", input, undefined, signal);
    },
    status: (id: string, signal?: AbortSignal) => request(id, "status", undefined, undefined, signal),
    upload: (id: string, bytes: Uint8Array, contentType: PersonalPhotoInput["contentType"], signal?: AbortSignal) => request(id, "upload", undefined, { bytes, contentType }, signal),
    complete: (id: string, signal?: AbortSignal) => request(id, "complete", undefined, undefined, signal),
    revoke: (id: string, signal?: AbortSignal) => request(id, "revoke", undefined, undefined, signal),
    async image(id: string, signal?: AbortSignal) {
      fence(); const key = uuid(id);
      const response = await transport.requestWithMetadata<unknown>(`${root}/${key}/content`, { method: "GET", auth: "required",
        replayPolicy: "safe-read", responseType: "private-image", assertSessionBinding: fence, signal })
        .catch(error => { fence(); throw error; });
      fence(); if (response.status !== 200) return invalid();
      const image = decodeImagePreview(response.data);
      return Object.freeze({ ...image, expiresAt: new Date(Math.min(Date.parse(image.expiresAt), Date.now() + 60000)).toISOString() });
    },
  };
}
