import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultError, privateResultId, privateResultTypes, type PrivateResultReader, type PrivateResultRecord } from "./ai-private-result.ts";
import { requirePrivateStorageIdentity } from "./ai-private-storage-identity.ts";

/** Internal staging object. Neither an order delivery nor a merchant read grant. */
export interface DesignerDeliveryCopy {
  readonly userId: string; readonly designVersionId: string; readonly sourceSha256: string;
  readonly storageIdentity: string; readonly sha256: string; readonly byteLength: number;
  readonly contentType: keyof typeof privateResultTypes; readonly objectKey: string;
}
export function captureDesignerDeliveryCopy(input: Omit<DesignerDeliveryCopy, "objectKey">): DesignerDeliveryCopy {
  const userId = privateResultId(input.userId), designVersionId = privateResultId(input.designVersionId);
  const storageIdentity = requirePrivateStorageIdentity(input.storageIdentity);
  if (!/^[a-f0-9]{64}$/u.test(input.sha256) || !/^[a-f0-9]{64}$/u.test(input.sourceSha256) ||
    !Number.isSafeInteger(input.byteLength) || input.byteLength < 1 || input.byteLength > AI_PRIVATE_RESULT_MAX_BYTES ||
    !Object.hasOwn(privateResultTypes, input.contentType)) throw privateResultError("DESIGNER_DELIVERY_COPY_INVALID", 400);
  return Object.freeze({ userId, designVersionId, sourceSha256: input.sourceSha256, storageIdentity,
    sha256: input.sha256, byteLength: input.byteLength, contentType: input.contentType,
    objectKey: `designer-delivery-copies/${userId}/${designVersionId}/${input.sha256}.${privateResultTypes[input.contentType]}` });
}
export interface DesignerDeliveryCopyStore extends PrivateResultReader {
  /** Create-only; an existing object must pass full content and privacy verification. */
  writeDesignerDeliveryCopy(input: DesignerDeliveryCopy, bytes: Uint8Array, options: { readonly signal: AbortSignal }): Promise<DesignerDeliveryCopy>;
}
export interface DesignerDeliveryCopyVersions {
  /** Must reauthorize the immutable persisted version and active source on every call. */
  resolve(userId: string, designVersionId: string): Promise<{
    readonly designVersionId: string; readonly sourceSha256: string;
    readonly authorizedUntil?: string;
    readonly source: { readonly userId: string; readonly asset: PrivateResultRecord };
  }>;
}
