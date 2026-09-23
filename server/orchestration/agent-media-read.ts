import { isUint8Array } from "node:util/types";
import { agentMediaSnapshot, type AgentMediaSource } from "../context/agent-app-media.ts";
import { privateResultError, type PrivateResultReader } from "../context/ai-private-result.ts";
import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { safetyHash } from "../context/agent-safety-review.ts";

/** Rechecks the entire authority snapshot after bounded, hash-verified object IO. */
export async function readAuthorizedAgentMedia(authorize: () => Promise<AgentMediaSource>, reader: PrivateResultReader, external: AbortSignal, timeoutMs: number) {
  const controller = new AbortController(); let rejectStop!: (error: Error) => void;
  const cancelled = new Promise<never>((_, reject) => { rejectStop = reject; });
  const stop = () => { controller.abort(); rejectStop(privateResultError("AI_PRIVATE_RESULT_STOPPED", 499)); };
  const timer = setTimeout(() => { controller.abort(); rejectStop(privateResultError("AI_PRIVATE_RESULT_TIMEOUT", 504)); }, timeoutMs);
  external.addEventListener("abort", stop, { once: true }); if (external.aborted) stop();
  try {
    return await Promise.race([cancelled, (async () => {
      controller.signal.throwIfAborted(); const source = await authorize(); controller.signal.throwIfAborted();
      const snapshot = agentMediaSnapshot(source); assertPrivateStorageIdentity(source.storageIdentity, reader.storageIdentity);
      const received = await reader.read(source.objectKey, { signal: controller.signal, maxBytes: source.byteLength, storageIdentity: source.storageIdentity });
      controller.signal.throwIfAborted();
      if (!isUint8Array(received) || received.byteLength !== source.byteLength) throw privateResultError("AI_PRIVATE_RESULT_CONTENT_INVALID", 502);
      const bytes = Buffer.from(received);
      if (safetyHash(bytes) !== source.sha256) throw privateResultError("AI_PRIVATE_RESULT_CONTENT_INVALID", 502);
      if (snapshot !== agentMediaSnapshot(await authorize())) throw privateResultError();
      // A managed catalog asset has no automatic deletion date. Its HTTP/cache
      // response still has a short lifetime and every subsequent read reauthorizes.
      controller.signal.throwIfAborted(); return { bytes, contentType: source.contentType,
        expiresAt: source.expiresAt ?? new Date(Date.now() + 60000).toISOString() };
    })()]);
  } finally { clearTimeout(timer); external.removeEventListener("abort", stop); }
}
