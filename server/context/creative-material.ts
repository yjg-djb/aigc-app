import type { PrivateResultRecord } from "./ai-private-result.ts";
import { createHash } from "node:crypto";
import { contentError, requireContentUuid } from "./content-community.ts";

export const IMAGE_LIMIT = 8 * 1024 * 1024;
export const VIDEO_LIMIT = 50 * 1024 * 1024;
export const materialTypes = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "video/quicktime": "mov" } as const;
export type MaterialType = keyof typeof materialTypes;
export type MaterialInput = { readonly name: string; readonly contentType: MaterialType; readonly byteLength: number; readonly md5: string };
export type Material = MaterialInput & { readonly id: string; readonly ownerId: string; readonly objectKey: string; readonly publicUrl: string; readonly state: "reserved" | "ready" | "revoked"; readonly sha256: string | null };
export type RevokedMaterial = Pick<Material, "id" | "ownerId" | "objectKey" | "contentType" | "state">;
export const materialError = (code: string, status = 409) => contentError("素材暂不可用，请重新选择或重试", status, `MATERIAL_${code}`);
export function captureMaterial(value: unknown): MaterialInput {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw materialError("INPUT_INVALID", 400);
  const v = value as Record<string, unknown>;
  if (Object.keys(v).some(k => !["name", "contentType", "byteLength", "md5"].includes(k))) throw materialError("INPUT_INVALID", 400);
  const type = v.contentType as MaterialType, length = v.byteLength;
  if (!Object.hasOwn(materialTypes, type) || typeof length !== "number" || !Number.isSafeInteger(length) || length < 16
    || length > (type.startsWith("image/") ? IMAGE_LIMIT : VIDEO_LIMIT)
    || typeof v.md5 !== "string" || !/^[a-f0-9]{32}$/u.test(v.md5)
    || typeof v.name !== "string" || !v.name.trim() || v.name.length > 120) throw materialError("INPUT_INVALID", 400);
  return Object.freeze({ name: v.name.trim(), contentType: type, byteLength: length, md5: v.md5 });
}
export function materialIds(value: unknown, limit = 3): readonly string[] {
  if (!Array.isArray(value) || value.length > limit) throw materialError("SELECTION_INVALID", 400);
  const ids = value.map(id => requireContentUuid(id, "素材"));
  if (new Set(ids).size !== ids.length) throw materialError("SELECTION_INVALID", 400);
  return Object.freeze(ids);
}
export function materialKey(owner: string, id: string, type: MaterialType) {
  return `creation-materials/${requireContentUuid(owner, "用户")}/${requireContentUuid(id, "素材")}.${materialTypes[type]}`;
}
export function verifyMaterialBytes(input: MaterialInput, bytes: Uint8Array): string {
  const b = Buffer.from(bytes);
  if (b.length !== input.byteLength || createHash("md5").update(b).digest("hex") !== input.md5) throw materialError("CONTENT_MISMATCH", 422);
  const png = b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  const jpeg = b[0] === 255 && b[1] === 216 && b[2] === 255 && b.at(-2) === 255 && b.at(-1) === 217;
  const webp = b.toString("ascii", 0, 4) === "RIFF" && b.toString("ascii", 8, 12) === "WEBP" && b.readUInt32LE(4) + 8 === b.length;
  const video = b.toString("ascii", 4, 8) === "ftyp" && b.readUInt32BE(0) >= 16 && b.readUInt32BE(0) <= b.length;
  if (!(input.contentType === "image/png" ? png : input.contentType === "image/jpeg" ? jpeg : input.contentType === "image/webp" ? webp : video)) throw materialError("FORMAT_INVALID", 422);
  return createHash("sha256").update(b).digest("hex");
}
export interface MaterialUpload {
  readonly url: string; readonly method: "PUT"; readonly headers: Readonly<Record<string, string>>; readonly expiresAt: string;
}
export interface MaterialObjectStore {
  sign(material: Material): Promise<MaterialUpload>;
  read(material: Material, signal: AbortSignal, route?: "public"): Promise<Uint8Array>;
  write(material: Material, bytes: Uint8Array, signal: AbortSignal): Promise<void>;
  /** Deletes the object and confirms it is absent (account deletion only). */
  remove(material: RevokedMaterial, signal: AbortSignal): Promise<void>;
}

export interface MaterialRepository {
  owned(owner: string, id: string): Promise<Material>;
  access(owner: string, id: string): Promise<Material>;
  reserve(owner: string, input: MaterialInput, key: string): Promise<Material>;
  ready(owner: string, id: string, sha: string): Promise<Material>;
  listIp(owner: string): Promise<readonly {id: string; title: string; category: string}[]>;
  isPublic(id: string, publicUrl: string): Promise<Material>;
  prune(): Promise<void>;
  /** Revoked materials of deleted accounts whose files still have to be removed. */
  purgeNextDeletedMaterial?(remove: (material: RevokedMaterial) => Promise<void>): Promise<boolean>;
  deletedOwnerMaterials(limit: number): Promise<readonly Material[]>;
  /** After the file is confirmed absent: remove the record and its previews. */
  forget(material: Material): Promise<void>;
  issuePreview(owner: string, id: string, hash: string): Promise<string>;
  readPreview(hash: string): Promise<Material>;
  works(owner: string): Promise<readonly {id: string; title: string}[]>;
  authorizeWork(owner: string, id: string): Promise<PrivateResultRecord>;
}
