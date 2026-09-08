export const AI_PRIVATE_RESULT_MAX_BYTES = 8 * 1024 * 1024;
export const privateResultTypes = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
export interface PrivateResultDescriptor {
  readonly generationId: string; readonly userId: string; readonly sha256: string;
  readonly storageIdentity?: string;
  readonly byteLength: number; readonly contentType: keyof typeof privateResultTypes; readonly expiresAt: string;
}
export interface PrivateResultRecord extends PrivateResultDescriptor { readonly objectKey: string; }
export interface PrivateResultRepository {
  register(value: PrivateResultDescriptor): Promise<void>;
  authorize(userId: string, generationId: string): Promise<PrivateResultRecord>;
  revoke(userId: string, generationId: string): Promise<void>;
}
/** Implementations must use a private bucket and enforce maxBytes while reading, never return a public URL. */
export interface PrivateResultReader {
  readonly storageIdentity?: string;
  read(key: string, options: { readonly signal: AbortSignal; readonly maxBytes: number; readonly storageIdentity?: string }): Promise<Uint8Array>;
}
/** Internal object IO only: a write receipt does not register, publish or authorize a result. */
export interface PrivateResultStore extends PrivateResultReader {
  write(value: PrivateResultDescriptor, bytes: Uint8Array, options: { readonly signal: AbortSignal }): Promise<PrivateResultRecord>;
}
export class PrivateResultError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly expose = true;
  constructor(code: string, statusCode: number) {
    super("私有生成结果不可访问，请刷新后重试。");
    this.code = code;
    this.statusCode = statusCode;
  }
}
export const privateResultError = (code = "AI_PRIVATE_RESULT_UNAVAILABLE", statusCode = 404) => new PrivateResultError(code, statusCode);
export function privateResultId(value: unknown): string {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(value)) throw privateResultError("AI_PRIVATE_RESULT_INPUT_INVALID", 400);
  return value;
}
export function validatePrivateResult(value: PrivateResultDescriptor): PrivateResultDescriptor {
  privateResultId(value.userId); privateResultId(value.generationId);
  if (typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(value.sha256) || !Number.isSafeInteger(value.byteLength) || value.byteLength < 1 || value.byteLength > AI_PRIVATE_RESULT_MAX_BYTES ||
    typeof value.contentType !== "string" || !Object.hasOwn(privateResultTypes, value.contentType) || typeof value.expiresAt !== "string" || !/^\d{4}-\d{2}-\d{2}T/u.test(value.expiresAt) || !Number.isFinite(Date.parse(value.expiresAt))) throw privateResultError("AI_PRIVATE_RESULT_INPUT_INVALID", 400);
  return { ...(value.storageIdentity === undefined ? {} : { storageIdentity: value.storageIdentity }), generationId: value.generationId, userId: value.userId, sha256: value.sha256, byteLength: value.byteLength, contentType: value.contentType, expiresAt: new Date(value.expiresAt).toISOString() };
}
export function privateResultKey(value: PrivateResultDescriptor): string {
  const valid = validatePrivateResult(value);
  return `ai-private-results/${valid.userId}/${valid.generationId}/${valid.sha256}.${privateResultTypes[valid.contentType]}`;
}
export const privateResultPath = (generationId: string) => `/api/ai/private-results/${privateResultId(generationId)}/content`;
