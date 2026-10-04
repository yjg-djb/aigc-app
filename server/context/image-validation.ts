/** Full decode is a separate server capability; a signature or moderation verdict is not its proof. */
export interface ImageValidationInput {
  readonly sha256: string;
  readonly byteLength: number;
  readonly contentType: "image/png" | "image/jpeg" | "image/webp";
}
export interface ImageValidator {
  validate(input: ImageValidationInput, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
}
export const DECODED_STILL_IMAGE_POLICY = "decoded-still-v1";
export const DECODED_STILL_IMAGE_MAX_PIXELS = 16_777_216;
