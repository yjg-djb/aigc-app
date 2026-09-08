import { assertPrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { requireAiGenerationLeaseSeconds, requireAiWorkerId } from "../context/ai-generation.ts";
import { capturePrivateCleanupClaim, type PrivateCleanupRepository, type PrivateObjectCleaner } from "../context/ai-private-cleanup.ts";
import { privateResultError } from "../context/ai-private-result.ts";

/** One bounded, explicitly invoked cleanup candidate. A missing-object observation is not a promise against future writes. */
export function createPrivateCleanupService(repository: PrivateCleanupRepository, storage: PrivateObjectCleaner, timeoutMs = 30000) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000) throw privateResultError("AI_PRIVATE_CLEANUP_POLICY_INVALID", 500);
  return {
    async processNext(worker: string, seconds: number, external?: AbortSignal) {
      const workerId = requireAiWorkerId(worker), leaseSeconds = requireAiGenerationLeaseSeconds(seconds);
      external?.throwIfAborted();
      const found = await repository.claimNext(workerId, leaseSeconds); if (!found) return null;
      const claim = capturePrivateCleanupClaim(found);
      if (claim.workerId !== workerId) throw privateResultError("AI_PRIVATE_CLEANUP_CLAIM_INVALID", 409);
      const controller = new AbortController(); let rejectStop!: (reason: unknown) => void;
      const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
      const stop = () => { const error = privateResultError("AI_PRIVATE_CLEANUP_OUTCOME_UNKNOWN", 503); controller.abort(error); rejectStop(error); };
      const timer = setTimeout(stop, timeoutMs); external?.addEventListener("abort", stop, { once: true });
      try {
        const receipt = await Promise.race([stopped, (async () => {
          if (external?.aborted) stop(); controller.signal.throwIfAborted();
          await repository.assertClaim(claim); controller.signal.throwIfAborted();
          assertPrivateStorageIdentity(claim.storageIdentity, storage.storageIdentity);
          const result = await storage.remove(claim.objectKey, controller.signal, claim.storageIdentity); controller.signal.throwIfAborted();
          if (result.objectKey !== claim.objectKey || result.outcome !== "absence_observed") throw privateResultError("AI_PRIVATE_CLEANUP_RECEIPT_INVALID", 502);
          return result;
        })()]);
        // The DB acknowledgement is awaited, never raced: a timer cannot undo a committed observation.
        controller.signal.throwIfAborted(); await repository.finish(claim, "absence_observed"); return receipt;
      } catch (cause) {
        try { await repository.finish(claim, "retry"); }
        catch (recording) { throw new AggregateError([cause, recording], "Private cleanup and recovery recording failed", { cause: recording }); }
        throw cause;
      } finally { clearTimeout(timer); external?.removeEventListener("abort", stop); }
    },
  };
}
