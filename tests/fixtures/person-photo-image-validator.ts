import type { ImageValidationInput, ImageValidator } from "../../server/context/image-validation.ts";
import { personPhotoHash } from "../../server/context/try-on-person-media.ts";
import { safetyPng } from "./agent-safety-review.ts";

/** Fixture-only capability: recognizes the one committed fully decodable PNG, never arbitrary image bytes. */
export const syntheticPersonPhotoImageValidator: ImageValidator = Object.freeze({
  async validate(input: ImageValidationInput, bytes: Uint8Array, signal: AbortSignal) {
    signal.throwIfAborted();
    if (input.sha256 !== personPhotoHash(safetyPng) || input.byteLength !== safetyPng.length || input.contentType !== "image/png"
      || !Buffer.from(bytes).equals(safetyPng)) throw Error("SYNTHETIC_IMAGE_NOT_VALIDATED");
  },
});
