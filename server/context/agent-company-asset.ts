import { privateResultError, privateResultId, privateResultTypes, type PrivateResultReader } from "./ai-private-result.ts";
import { requirePrivateStorageIdentity } from "./ai-private-storage-identity.ts";

export interface CompanyAssetDescriptor {
  readonly assetId: string; readonly userId: string; readonly rightsRef: string;
  readonly sha256: string; readonly byteLength: number; readonly contentType: keyof typeof privateResultTypes;
  readonly storageIdentity: string; readonly expiresAt: string | null;
  /** Only trusted catalog operators may register reusable company-owned assets. */
  readonly retention?: "until_revoked";
}
export interface CompanyAssetRecord extends CompanyAssetDescriptor { readonly objectKey: string; }
export interface CompanyAssetStore extends PrivateResultReader {
  writeCompanyAsset(value: CompanyAssetDescriptor, bytes: Uint8Array, options: { readonly signal: AbortSignal }): Promise<CompanyAssetRecord>;
}
export function captureCompanyAsset(value: CompanyAssetDescriptor): CompanyAssetRecord {
  const assetId = privateResultId(value.assetId), userId = privateResultId(value.userId);
  const managed = value.retention === "until_revoked" && value.expiresAt === null;
  if (typeof value.rightsRef !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.rightsRef) || typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/u.test(value.sha256)
    || !Number.isSafeInteger(value.byteLength) || value.byteLength < 16 || value.byteLength > 7000000
    || !Object.hasOwn(privateResultTypes, value.contentType)
    || (!managed && (value.retention !== undefined || typeof value.expiresAt !== "string"
      || !/^\d{4}-\d{2}-\d{2}T/u.test(value.expiresAt) || !Number.isFinite(Date.parse(value.expiresAt))))) throw privateResultError("AI_COMPANY_ASSET_INPUT_INVALID", 400);
  requirePrivateStorageIdentity(value.storageIdentity);
  return Object.freeze({ assetId, userId, rightsRef: value.rightsRef, sha256: value.sha256, byteLength: value.byteLength,
    contentType: value.contentType, storageIdentity: value.storageIdentity, expiresAt: managed ? null : new Date(value.expiresAt!).toISOString(),
    ...(managed ? { retention: "until_revoked" as const } : {}),
    objectKey: `company-private-assets/${userId}/${assetId}/${value.sha256}.${privateResultTypes[value.contentType]}` });
}
export function companyAssetSnapshot(value: CompanyAssetRecord): string {
  const captured = captureCompanyAsset(value);
  if (value.objectKey !== captured.objectKey) throw privateResultError();
  return JSON.stringify(captured);
}
