import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { privateResultError, privateResultId, privateResultKey, validatePrivateResult } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity, requirePrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { captureDesignerDeliveryCopy, type DesignerDeliveryCopyStore, type DesignerDeliveryCopyVersions } from "../context/designer-delivery-copy.ts";

/** Candidate only. No route, durable readiness state, cleanup or order binding.
 * A receipt proves a checked staging copy at that instant, never purchase authority.
 * Failed/unknown writes may leave a private object; never delete on failure because
 * another attempt may use it. Explicit retries reauthorize and use create-only IO.
 */
export function createDesignerDeliveryCopyService(versions: DesignerDeliveryCopyVersions, storage: DesignerDeliveryCopyStore) {
  const conflict = () => privateResultError("DESIGNER_DELIVERY_COPY_CONFLICT", 409);
  return {
    async stage(user: string, version: string, external: AbortSignal) {
      const userId = privateResultId(user), designVersionId = privateResultId(version);
      const signal = AbortSignal.any([external, AbortSignal.timeout(15000)]);
      async function authorize() {
        signal.throwIfAborted();
        const resolved = await versions.resolve(userId, designVersionId);
        signal.throwIfAborted();
        const asset = validatePrivateResult(resolved.source.asset);
        const authorizedUntil = resolved.authorizedUntil ?? asset.expiresAt;
        if (resolved.designVersionId !== designVersionId || resolved.source.userId !== userId || asset.userId !== userId ||
          resolved.source.asset.objectKey !== privateResultKey(asset) || !Number.isFinite(Date.parse(authorizedUntil)) || Date.parse(authorizedUntil) <= Date.now()) throw conflict();
        assertPrivateStorageIdentity(asset.storageIdentity, storage.storageIdentity);
        const copy = captureDesignerDeliveryCopy({ userId, designVersionId, sourceSha256: resolved.sourceSha256,
          storageIdentity: requirePrivateStorageIdentity(asset.storageIdentity), sha256: asset.sha256, byteLength: asset.byteLength, contentType: asset.contentType });
        return { copy, sourceKey: privateResultKey(asset), expiresAt: authorizedUntil };
      }
      const original = await authorize();
      const reauthorize = async () => { if (JSON.stringify(await authorize()) !== JSON.stringify(original)) throw conflict(); };
      const received = await storage.read(original.sourceKey, { signal, maxBytes: original.copy.byteLength, storageIdentity: original.copy.storageIdentity });
      signal.throwIfAborted();
      if (!isUint8Array(received) || received.byteLength !== original.copy.byteLength) throw conflict();
      const bytes = Buffer.from(received);
      if (createHash("sha256").update(bytes).digest("hex") !== original.copy.sha256) throw conflict();
      await reauthorize();
      const receipt = await storage.writeDesignerDeliveryCopy(original.copy, bytes, { signal });
      const written = captureDesignerDeliveryCopy(receipt);
      signal.throwIfAborted();
      if (receipt.objectKey !== written.objectKey || JSON.stringify(written) !== JSON.stringify(original.copy)) throw conflict();
      await reauthorize();
      return Object.freeze({ ...original.copy, state: "staged" as const });
    },
  };
}
