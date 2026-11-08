import { createHash } from "node:crypto";
import { privateResultId, privateResultTypes } from "./ai-private-result.ts";
import { tryOnError, tryOnSource, type TryOnResolvedSource, type TryOnSource } from "./display-try-on.ts";

export interface TryOnSourceGrant {
  readonly tokenSha256: string; readonly ownerId: string; readonly source: TryOnSource; readonly sourceId: string;
  readonly snapshotJson: string; readonly sha256: string; readonly contentType: keyof typeof privateResultTypes; readonly expiresAt: string;
}
export interface TryOnSourceReadReference {
  readonly sha256: string; readonly contentType: keyof typeof privateResultTypes; readonly expiresAt: string;
}
export interface TryOnSourceGrantRepository {
  create(grant: TryOnSourceGrant): Promise<void>;
  authorize(tokenSha256: string): Promise<TryOnSourceGrant>;
  pruneExpired(): Promise<number>;
}
export interface GrantSourceIdentity {
  readonly source: TryOnSource; readonly id: string; readonly snapshotJson: string;
}
export type TryOnSourceRead<T extends GrantSourceIdentity = TryOnResolvedSource> = (userId: string, source: TryOnSource, id: string, signal: AbortSignal) => Promise<
  TryOnSourceReadReference & { readonly bytes: Uint8Array; readonly source: T }>;
export const tryOnSourceGrantHash = (input: Uint8Array | string) => createHash("sha256").update(input).digest("hex");
export const tryOnSourceGrantError = () => tryOnError("AI_TRY_ON_SOURCE_MEDIA_UNAVAILABLE", 404);
export function captureTryOnSourceGrant(input: TryOnSourceGrant): TryOnSourceGrant {
  try {
    const value = { ...input };
    if (!/^[a-f0-9]{64}$/u.test(value.tokenSha256) || !/^[a-f0-9]{64}$/u.test(value.sha256)
      || !Object.hasOwn(privateResultTypes, value.contentType) || typeof value.snapshotJson !== "string"
      || Buffer.byteLength(value.snapshotJson) > 524288 || !Number.isFinite(Date.parse(value.expiresAt))
      || new Date(value.expiresAt).toISOString() !== value.expiresAt) throw tryOnSourceGrantError();
    const snapshot: unknown = JSON.parse(value.snapshotJson);
    if (!snapshot || typeof snapshot !== "object" || Array.isArray(snapshot) || !("source" in snapshot) || !("id" in snapshot)
      || snapshot.source !== value.source || snapshot.id !== value.sourceId) throw tryOnSourceGrantError();
    return Object.freeze({ tokenSha256: value.tokenSha256, ownerId: privateResultId(value.ownerId), source: tryOnSource(value.source),
      sourceId: privateResultId(value.sourceId), snapshotJson: value.snapshotJson, sha256: value.sha256,
      contentType: value.contentType, expiresAt: value.expiresAt });
  } catch { throw tryOnSourceGrantError(); }
}
