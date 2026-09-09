import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { AI_PRIVATE_RESULT_MAX_BYTES, PrivateResultError, privateResultError, privateResultId, privateResultKey, type PrivateResultReader, type PrivateResultRepository } from "../context/ai-private-result.ts";

export function createPrivateResultService(repository: PrivateResultRepository, reader: PrivateResultReader, timeoutMs = 5000) {
  return {
    async revoke(userId: string, id: string) {
      try { await repository.revoke(privateResultId(userId), privateResultId(id)); }
      catch (cause) { if (cause instanceof PrivateResultError) throw cause; throw Object.assign(privateResultError("AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE", 503), { cause }); }
    },
    ...createPrivateResultReadService(repository, reader, timeoutMs),
  };
}

export function createPrivateResultReadService(repository: Pick<PrivateResultRepository,"authorize">, reader: PrivateResultReader, timeoutMs = 5000) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw privateResultError("AI_PRIVATE_RESULT_POLICY_INVALID", 500);
  return {
    async read(user: string, generation: string, signal?: AbortSignal) {
      const userId = privateResultId(user), id = privateResultId(generation), controller = new AbortController();
      let stopped = privateResultError("AI_PRIVATE_RESULT_STOPPED", 499), rejectStop!: (reason: Error) => void;
      const stop = () => { controller.abort(); rejectStop(stopped); };
      const cancelled = new Promise<never>((_, reject) => { rejectStop = reject; });
      const check = () => { if (controller.signal.aborted) throw stopped; };
      signal?.addEventListener("abort", stop, { once: true }); if (signal?.aborted) stop();
      const timer = setTimeout(() => { stopped = privateResultError("AI_PRIVATE_RESULT_TIMEOUT", 504); stop(); }, timeoutMs);
      try {
        return await Promise.race([cancelled, (async () => {
          check(); const result = await repository.authorize(userId, id); check();
          if (result.userId !== userId || result.generationId !== id || result.objectKey !== privateResultKey(result)) throw privateResultError();
          assertPrivateStorageIdentity(result.storageIdentity, reader.storageIdentity);
          const received = await reader.read(result.objectKey, { signal: controller.signal, maxBytes: AI_PRIVATE_RESULT_MAX_BYTES, storageIdentity: result.storageIdentity }); check();
          if (!isUint8Array(received) || received.byteLength !== result.byteLength || received.byteLength > AI_PRIVATE_RESULT_MAX_BYTES) throw privateResultError("AI_PRIVATE_RESULT_CONTENT_INVALID", 502);
          const bytes = Buffer.from(received);
          if (createHash("sha256").update(bytes).digest("hex") !== result.sha256) throw privateResultError("AI_PRIVATE_RESULT_CONTENT_INVALID", 502);
          // Final authority check is the read's authorization point; no bytes or storage URL are exposed before it.
          const current = await repository.authorize(userId, id); check();
          assertPrivateStorageIdentity(current.storageIdentity, result.storageIdentity);
          if (current.objectKey !== result.objectKey || current.sha256 !== result.sha256 || current.contentType !== result.contentType || current.byteLength !== result.byteLength || current.expiresAt !== result.expiresAt) throw privateResultError();
          return { bytes, contentType: result.contentType, expiresAt: current.expiresAt };
        })()]);
      } catch (cause) { if (cause instanceof PrivateResultError) throw cause; throw Object.assign(privateResultError("AI_PRIVATE_RESULT_STORAGE_UNAVAILABLE", 503), { cause }); }
      finally { clearTimeout(timer); signal?.removeEventListener("abort", stop); }
    },
  };
}
