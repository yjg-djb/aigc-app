import { randomBytes } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { AI_PRIVATE_RESULT_MAX_BYTES } from "../context/ai-private-result.ts";
import { captureTryOnSourceGrant, tryOnSourceGrantError, tryOnSourceGrantHash,
  type GrantSourceIdentity, type TryOnSourceGrant, type TryOnSourceGrantRepository, type TryOnSourceRead, type TryOnSourceReadReference } from "../context/try-on-source-grant.ts";
import type { TryOnResolvedSource, TryOnSource, TryOnSourceRepository } from "../context/display-try-on.ts";

export function createTryOnSourceGrantService(options: {
  readonly repository: TryOnSourceGrantRepository; readonly inspect: TryOnSourceRepository["inspect"];
  readonly readSource: TryOnSourceRead; readonly ttlMs: number; readonly now?: () => number;
}) {
  return createSourceGrantService<TryOnResolvedSource>(options);
}

export function createSourceGrantService<T extends GrantSourceIdentity>(options: {
  readonly repository: TryOnSourceGrantRepository; readonly inspect: (userId: string, source: TryOnSource, id: string) => Promise<T>;
  readonly readSource: TryOnSourceRead<T>; readonly ttlMs: number; readonly now?: () => number;
}) {
  const { repository, inspect, readSource, ttlMs } = options, now = options.now ?? Date.now;
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1000 || ttlMs > 3600_000) throw tryOnSourceGrantError();
  async function inspectGrant(grant: TryOnSourceGrant) {
    if (Date.parse(grant.expiresAt) <= now()) throw tryOnSourceGrantError();
    const current = await inspect(grant.ownerId, grant.source, grant.sourceId);
    if (current.source !== grant.source || current.id !== grant.sourceId || current.snapshotJson !== grant.snapshotJson || Date.parse(grant.expiresAt) <= now())
      throw tryOnSourceGrantError();
  }
  return {
    pruneExpired: () => repository.pruneExpired(),
    async issue(user: string, source: T, readReference: TryOnSourceReadReference) {
      // Only stable strings leave the caller's objects before the first await.
      const token = randomBytes(32).toString("base64url"), expiry = Math.min(Date.parse(readReference.expiresAt), now() + ttlMs);
      if (!Number.isFinite(expiry) || expiry <= now()) throw tryOnSourceGrantError();
      const grant = captureTryOnSourceGrant({ tokenSha256: tryOnSourceGrantHash(token), ownerId: user, source: source.source,
        sourceId: source.id, snapshotJson: source.snapshotJson, sha256: readReference.sha256,
        contentType: readReference.contentType, expiresAt: new Date(expiry).toISOString() });
      await inspectGrant(grant); await repository.create(grant); await inspectGrant(grant);
      return { token, expiresAt: grant.expiresAt, sha256: grant.sha256, contentType: grant.contentType };
    },
    async readGrant(token: string, signal: AbortSignal) {
      signal.throwIfAborted();
      if (typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(token) || Buffer.from(token, "base64url").toString("base64url") !== token) throw tryOnSourceGrantError();
      const tokenHash = tryOnSourceGrantHash(token), before = captureTryOnSourceGrant(await repository.authorize(tokenHash));
      if (before.tokenSha256 !== tokenHash) throw tryOnSourceGrantError();
      await inspectGrant(before); signal.throwIfAborted();
      const result = await readSource(before.ownerId, before.source, before.sourceId, signal);
      signal.throwIfAborted();
      if (!isUint8Array(result.bytes) || result.bytes.byteLength < 16 || result.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES)
        throw tryOnSourceGrantError();
      const bytes = Buffer.from(result.bytes);
      const resultExpiry = Date.parse(result.expiresAt);
      if (result.source.source !== before.source || result.source.id !== before.sourceId || result.source.snapshotJson !== before.snapshotJson
        || result.contentType !== before.contentType || result.sha256 !== before.sha256 || tryOnSourceGrantHash(bytes) !== before.sha256
        || !Number.isFinite(resultExpiry) || resultExpiry <= now()) throw tryOnSourceGrantError();
      const after = captureTryOnSourceGrant(await repository.authorize(tokenHash));
      if (JSON.stringify(after) !== JSON.stringify(before)) throw tryOnSourceGrantError();
      await inspectGrant(after); signal.throwIfAborted();
      const expiresAt = Math.min(Date.parse(after.expiresAt), resultExpiry);
      if (expiresAt <= now()) throw tryOnSourceGrantError();
      return { bytes, sha256: after.sha256, contentType: after.contentType,
        expiresAt: new Date(expiresAt).toISOString() };
    },
  };
}
