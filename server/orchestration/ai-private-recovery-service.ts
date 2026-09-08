import { requireAiWorkerId } from "../context/ai-generation.ts";
import { capturePrivateRecoveryClaim, type PrivateRecoveryOutcome, type PrivateRecoveryRepository } from "../context/ai-private-recovery.ts";
import { privateResultError } from "../context/ai-private-result.ts";
import { requireAgentScope } from "../context/creative-agent-submission.ts";
import type { createCreativeAgentSubmissionService } from "./creative-agent-submission-service.ts";
import type { createCreativeAgentPrivateResultService } from "./creative-agent-private-result-service.ts";

/** Existing commands only: deliberately has no submit, generate, requeue or credit-settlement port. */
export function createPrivateRecoveryService(repository: PrivateRecoveryRepository,
  submissions: Pick<ReturnType<typeof createCreativeAgentSubmissionService>, "observeAttempt">,
  bridge: ReturnType<typeof createCreativeAgentPrivateResultService>,
  options: { readonly scopeHash: string; readonly workerId: string; readonly timeoutMs?: number }) {
  const scope = requireAgentScope(options.scopeHash), worker = requireAiWorkerId(options.workerId), timeout = options.timeoutMs ?? 90000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 90000) throw privateResultError("AI_PRIVATE_RECOVERY_POLICY_INVALID", 500);
  return {
    async runOnce(external?: AbortSignal) {
      external?.throwIfAborted();
      const found = await repository.claimNext(scope, worker, 120); if (!found) return { status: "idle" as const };
      const claim = capturePrivateRecoveryClaim(found);
      if (claim.scopeHash !== scope || claim.workerId !== worker) throw privateResultError("AI_PRIVATE_RECOVERY_CLAIM_INVALID", 409);
      const controller = new AbortController(), signal = controller.signal;
      let rejectStop!: (error: Error) => void;
      const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
      const stop = () => { const error = privateResultError("AI_PRIVATE_RECOVERY_STOPPED", 503); controller.abort(error); rejectStop(error); };
      const timer = setTimeout(stop, timeout); external?.addEventListener("abort", stop, { once: true });
      let outcome: PrivateRecoveryOutcome;
      try {
        outcome = await Promise.race([stopped, (async (): Promise<PrivateRecoveryOutcome> => {
          if (external?.aborted) stop(); signal.throwIfAborted(); await repository.assertClaim(claim); signal.throwIfAborted();
          if (claim.hasPublication) {
            if (!claim.hasReceipt) return "needs_review";
            await bridge.resumeOriginalObject(claim.userId, claim.generationId, worker, 120, signal);
            signal.throwIfAborted(); return "completed";
          }
          const observed = await submissions.observeAttempt(claim, { signal }); signal.throwIfAborted();
          if (!observed.observation.task || observed.observation.task.status === "failed") return "needs_review";
          if (observed.observation.task.status !== "completed") return "retry_wait";
          await repository.assertClaim(claim); signal.throwIfAborted();
          await bridge.publishObservedAttempt(claim, signal); signal.throwIfAborted(); return "completed";
        })()]);
      } catch (cause) {
        // A late DB commit is reconciled from its stored original receipt on the next claim.
        const code = cause && typeof cause === "object" && "code" in cause ? cause.code : null;
        const review = code === "AI_PRIVATE_STORAGE_IDENTITY_REQUIRED" || code === "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" || code === "AI_AGENT_PRIVATE_REVIEW_REQUIRED" || code === "AI_AGENT_PRIVATE_RESULT_INVALID" || claim.attempt >= 12;
        try { await repository.finish(claim, review ? "needs_review" : "retry_wait"); }
        catch (recording) { throw new AggregateError([cause, recording], "Private recovery and checkpoint failed", { cause: recording }); }
        throw cause;
      } finally { clearTimeout(timer); external?.removeEventListener("abort", stop); }
      if (outcome === "retry_wait" && claim.attempt >= 12) outcome = "needs_review";
      // Await the actual checkpoint; a timer cannot imply a database rollback.
      await repository.finish(claim, outcome);
      return { status: outcome, generationId: claim.generationId };
    },
  };
}
