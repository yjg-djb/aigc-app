import { isUint8Array } from "node:util/types";
import { DECODED_STILL_IMAGE_MAX_PIXELS, DECODED_STILL_IMAGE_POLICY, type ImageValidationInput, type ImageValidator } from "../context/image-validation.ts";
import { PERSON_PHOTO_MAX_BYTES, personPhotoError, personPhotoHash } from "../context/try-on-person-media.ts";
import { createCreativeAgentRequest } from "./creative-agent-http.ts";

// Existing committed 73-byte 2x2 PNG; unlike a signature-only fixture it fully decodes.
const probe = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGNQ7mUBIgYIBQAUOgLRQ6iALQAAAABJRU5ErkJggg==", "base64");
const unavailable = () => personPhotoError("AI_PERSON_PHOTO_VALIDATION_UNAVAILABLE", 503);
const invalid = () => personPhotoError("AI_PERSON_PHOTO_CONTENT_INVALID", 422);
function record(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === "object" && !Array.isArray(value); }

/** The existing authenticated Agent transport owns timeout, cancellation and bounded response reads. */
export function createCreativeAgentImageValidator(options: {
  readonly baseUrl: string; readonly token: string; readonly timeoutMs: number; readonly fetcher: typeof fetch;
}): ImageValidator & { preflight(signal: AbortSignal): Promise<void> } {
  if (options.token.length < 32 || !Number.isSafeInteger(options.timeoutMs) || options.timeoutMs < 1) throw unavailable();
  const request = createCreativeAgentRequest({ ...options, timeoutMs: Math.min(options.timeoutMs, 25_000) });
  async function validate(input: ImageValidationInput, received: Uint8Array, signal: AbortSignal, expectedSize?: { width: number; height: number }): Promise<void> {
    signal.throwIfAborted();
    const captured = Object.freeze({ sha256: input.sha256, byteLength: input.byteLength, contentType: input.contentType });
    if (!isUint8Array(received) || !Number.isSafeInteger(captured.byteLength) || captured.byteLength < 16 || captured.byteLength > PERSON_PHOTO_MAX_BYTES
      || received.byteLength !== captured.byteLength || !/^[a-f0-9]{64}$/u.test(captured.sha256)
      || !["image/png", "image/jpeg", "image/webp"].includes(captured.contentType)) throw invalid();
    const bytes = new Uint8Array(received);
    if (personPhotoHash(bytes) !== captured.sha256) throw invalid();
    let response: unknown;
    try {
      response = await request("/media/image-validation", { method: "POST", body: bytes, signal,
        headers: { "Content-Type": captured.contentType, "Content-Length": String(captured.byteLength), "X-Content-Sha256": captured.sha256 } }, "binary");
    } catch (error) {
      signal.throwIfAborted();
      if (record(error) && error.code === "AI_ENGINE_TIMEOUT") throw personPhotoError("AI_PERSON_PHOTO_VALIDATION_TIMEOUT", 504);
      throw unavailable();
    }
    signal.throwIfAborted();
    if (!record(response) || !Number.isInteger(response.status) || !record(response.body)) throw unavailable();
    const body = response.body;
    if (response.status !== 200) {
      const detail = body.detail;
      // Only the agreed content refusal is a photo failure; missing capability/auth/limits stay unavailable.
      if (response.status === 422 && Object.keys(body).join(",") === "detail" && record(detail)
        && Object.keys(detail).join(",") === "code" && detail.code === "IMAGE_VALIDATION_CONTENT_INVALID") throw invalid();
      if (response.status === 504 && record(detail) && detail.code === "IMAGE_VALIDATION_TIMEOUT") throw personPhotoError("AI_PERSON_PHOTO_VALIDATION_TIMEOUT", 504);
      throw unavailable();
    }
    if (Object.keys(body).sort().join(",") !== "byteLength,contentType,frames,height,policy,sha256,width"
      || body.policy !== DECODED_STILL_IMAGE_POLICY || body.sha256 !== captured.sha256 || body.byteLength !== captured.byteLength
      || body.contentType !== captured.contentType || body.frames !== 1
      || !Number.isSafeInteger(body.width) || !Number.isSafeInteger(body.height)
      || typeof body.width !== "number" || typeof body.height !== "number" || body.width < 1 || body.height < 1
      || body.width > DECODED_STILL_IMAGE_MAX_PIXELS || body.height > DECODED_STILL_IMAGE_MAX_PIXELS
      || body.width * body.height > DECODED_STILL_IMAGE_MAX_PIXELS
      || (expectedSize && (body.width !== expectedSize.width || body.height !== expectedSize.height))) throw unavailable();
  }
  return Object.freeze({ validate, preflight: (signal: AbortSignal) => validate({ sha256: personPhotoHash(probe), byteLength: probe.length, contentType: "image/png" }, probe, signal, { width: 2, height: 2 }) });
}
