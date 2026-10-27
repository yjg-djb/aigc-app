import type { PersonalPhoto, PersonalPhotoInput, createPersonalPhotoClient } from "./agentClient/personPhotos.ts";
import { personalPhotoConsentVersion } from "./agentClient/personPhotos.ts";
import type { PersonalPhotoSelection } from "../../platform/media/personalPhotoGallery.ts";
import { assertNotAborted } from "../../platform/network/assertNotAborted.ts";

export type PersonalPhotoApi = ReturnType<typeof createPersonalPhotoClient>;
/** In-memory retry state. Never persisted, logged or entered into a task draft. */
export function createPersonalPhotoTransfer(selection: PersonalPhotoSelection, key: string) {
  let photo: PersonalPhoto | null = null, uploaded = false, disposed = false;
  const input: PersonalPhotoInput = { idempotencyKey: key, sha256: selection.sha256, byteLength: selection.byteLength,
    contentType: selection.contentType, consent: { accepted: true, version: personalPhotoConsentVersion, purpose: "personal_try_on" } };
  let bytes: Uint8Array | null = selection.bytes;
  const check = (signal: AbortSignal) => { assertNotAborted(signal); if (disposed) throw Error("PERSONAL_PHOTO_DISPOSED"); };
  return {
    get photo() { return photo; },
    async run(api: PersonalPhotoApi, signal: AbortSignal, observe: (value: PersonalPhoto) => void) {
      check(signal);
      photo = photo ? await api.status(photo.id, signal) : await api.begin(input, signal);
      check(signal); observe(photo);
      if (photo.state === "uploading") {
        if (!uploaded) {
          if (!bytes) throw Error("PERSONAL_PHOTO_BYTES_RELEASED");
          photo = await api.upload(photo.id, bytes, input.contentType, signal);
          check(signal); uploaded = true; bytes.fill(0); bytes = null;
        }
        photo = await api.complete(photo.id, signal);
      } else if (photo.state === "reviewing" || photo.state === "publishing") {
        // Server completion reconciles its durable claim; it never starts a second review.
        photo = await api.complete(photo.id, signal);
      }
      check(signal); observe(photo); return photo;
    },
    dispose() { disposed = true; bytes?.fill(0); bytes = null; },
  };
}
