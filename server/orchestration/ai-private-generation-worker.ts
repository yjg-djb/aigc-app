import { assessGenerationSafety, generationAttemptFence, requireAiGenerationLeaseSeconds, requireAiWorkerId, type AiGenerationRepository, type GenerationJob } from "../context/ai-generation.ts";
import { privateResultError } from "../context/ai-private-result.ts";
import type { PrivateGeneratedContent } from "../context/ai-private-publication.ts";
import type { createPrivatePublicationService } from "./ai-private-publication-service.ts";

export interface PrivateGenerationEngine {
  generate(job: GenerationJob, signal: AbortSignal): Promise<PrivateGeneratedContent>;
}
function pending(cause: unknown) {
  const error = Object.assign(privateResultError("AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED", 503), { retryable: false });
  Object.defineProperty(error, "cause", { value: cause }); return error;
}
/** Explicit worker candidate, reusing the main queue/safety/invocation repositories. Not started by server/worker.ts. */
export function createPrivateGenerationWorker(repository: Pick<AiGenerationRepository, "claimNext" | "recordSafety" | "markProviderInvoked">, engine: PrivateGenerationEngine, publication: ReturnType<typeof createPrivatePublicationService>, timeoutMs = 120000) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw privateResultError("AI_PRIVATE_WORKER_POLICY_INVALID", 500);
  return {
    async processNext(worker: string, seconds: number, external?: AbortSignal) {
      const workerId = requireAiWorkerId(worker), leaseSeconds = requireAiGenerationLeaseSeconds(seconds);
      if (external?.aborted) throw pending(external.reason);
      const job = await repository.claimNext(workerId, leaseSeconds); if (!job) return null;
      const fence = generationAttemptFence(job, workerId), controller = new AbortController();
      let rejectStop!: (reason: Error) => void;
      const cancelled = new Promise<never>((_, reject) => { rejectStop = reject; });
      const stop = () => { controller.abort(); rejectStop(pending(controller.signal.reason)); };
      external?.addEventListener("abort", stop, { once: true });
      const timer = setTimeout(stop, timeoutMs);
      try {
        return await Promise.race([cancelled, (async () => {
          if (external?.aborted) stop(); controller.signal.throwIfAborted();
          const safety = assessGenerationSafety(job.input);
          await repository.recordSafety(job.user_id, job.id, `${job.kind}_worker`, "worker", safety); controller.signal.throwIfAborted();
          if (safety.decision !== "allow") throw privateResultError("AI_PRIVATE_WORKER_SAFETY_REVIEW_REQUIRED", 422);
          await publication.assertAttempt(fence); controller.signal.throwIfAborted();
          await repository.markProviderInvoked(fence); controller.signal.throwIfAborted();
          await publication.assertAttempt(fence); controller.signal.throwIfAborted();
          const content = await engine.generate(job, controller.signal); controller.signal.throwIfAborted();
          return publication.publish(fence, content, controller.signal);
        })()]);
      } catch (cause) {
        // No generic generation fail/requeue: an upload or commit might have succeeded. Recovery follows the durable original intent.
        throw pending(cause);
      } finally { clearTimeout(timer); external?.removeEventListener("abort", stop); }
    },
    resume: publication.resume,
  };
}
