import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import { privatePublicationFence } from "../context/ai-private-publication.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultError } from "../context/ai-private-result.ts";
import { agentPrivateResultError, assertAgentPrivateBinding, captureAgentPrivateBinding, captureAgentPrivateReceipt, type AgentPrivateArtifactPort, type AgentPrivateReceiptRepository, type AgentPrivateReviewPort } from "../context/creative-agent-private-result.ts";
import { captureAgentRecoverySubmission, requireAgentScope, restoreAgentSubmissionInput } from "../context/creative-agent-submission.ts";
import type { GenerationAttemptFence } from "../context/ai-generation.ts";
import type { createCreativeAgentSubmissionService } from "./creative-agent-submission-service.ts";
import type { createPrivatePublicationService } from "./ai-private-publication-service.ts";
import type { OutputReviewSink } from "../context/agent-output-review.ts";
import { rejectedAgentContent, type AgentFailureSink } from "../context/agent-app-failure.ts";

/** Queries the original bound task only. No task creation, generic retry, URL fetching or default artifact adapter. */
export function createCreativeAgentPrivateResultService(dependencies: {
  readonly submissions: Pick<ReturnType<typeof createCreativeAgentSubmissionService>, "observeAttempt" | "checkpoint">;
  readonly artifacts: AgentPrivateArtifactPort; readonly review: AgentPrivateReviewPort;
  readonly receipts: AgentPrivateReceiptRepository; readonly publication: ReturnType<typeof createPrivatePublicationService>;
  readonly onFailure?: AgentFailureSink;
  readonly onReviewUnavailable?: OutputReviewSink;
}, timeoutMs = 60000) {
  const scope = requireAgentScope(dependencies.artifacts.scopeHash);
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60000) throw agentPrivateResultError();
  return {
    async publishObservedAttempt(value: GenerationAttemptFence, external?: AbortSignal) {
      const fence = privatePublicationFence(value), controller = new AbortController(), signal = controller.signal;
      let rejectStop!: (reason: unknown) => void;
      const stopped = new Promise<never>((_, reject) => { rejectStop = reject; });
      const stop = () => { const error = privateResultError("AI_AGENT_PRIVATE_RESULT_RECOVERY_REQUIRED", 503); controller.abort(error); rejectStop(error); };
      const timer = setTimeout(stop, timeoutMs); external?.addEventListener("abort", stop, { once: true });
      try {
        return await Promise.race([stopped, (async () => {
          if (external?.aborted) stop(); signal.throwIfAborted();
          await dependencies.publication.assertAttempt(fence); signal.throwIfAborted();
          const observed = await dependencies.submissions.observeAttempt(fence, { signal }); signal.throwIfAborted();
          const submission = captureAgentRecoverySubmission(observed.observation.submission, fence.userId, fence.generationId);
          restoreAgentSubmissionInput(submission);
          const binding = captureAgentPrivateBinding(submission), task = observed.observation.task, record = observed.recorded;
          if (binding.scopeHash !== scope || !task || task.taskId !== binding.taskId || task.status !== "completed" || !record || record.status !== "completed"
            || record.userId !== fence.userId || record.generationId !== fence.generationId || record.scopeHash !== scope || record.taskId !== binding.taskId
            || record.attemptCount !== fence.attemptCount || record.workerId !== fence.workerId) throw agentPrivateResultError();
          await dependencies.publication.assertAttempt(fence); signal.throwIfAborted();
          const artifact = await dependencies.artifacts.read(submission, task, signal); signal.throwIfAborted();
          assertAgentPrivateBinding(artifact, binding);
          if (!isUint8Array(artifact.bytes) || artifact.bytes.byteLength < 1 || artifact.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES) throw agentPrivateResultError();
          const bytes = Buffer.from(artifact.bytes), hash = createHash("sha256").update(bytes).digest("hex");
          const captured = captureAgentPrivateReceipt({ ...artifact, reviewId: "pending", reviewPolicy: "pending" });
          if (captured.sha256 !== hash || captured.byteLength !== bytes.length || Date.parse(captured.expiresAt) <= Date.now()) throw agentPrivateResultError();
          const metadata = { ...binding, sha256: captured.sha256, byteLength: captured.byteLength, contentType: captured.contentType,
            expiresAt: captured.expiresAt, artifactId: captured.artifactId, providerRequestId: captured.providerRequestId };
          await dependencies.publication.assertAttempt(fence); signal.throwIfAborted();
          const reviewed = await dependencies.review.review(metadata, Buffer.from(bytes), signal); signal.throwIfAborted();
          if (reviewed.decision === "review" && reviewed.sha256 === hash && dependencies.onReviewUnavailable) {
            await dependencies.onReviewUnavailable(fence, metadata, reviewed, task.taskVersion ?? 0);
          }
          if (dependencies.onFailure) {
            const failure = rejectedAgentContent(binding, task.taskVersion, metadata.artifactId, hash, reviewed);
            if (failure) await dependencies.onFailure(fence, failure);
          }
          if (reviewed.decision !== "allow" || reviewed.sha256 !== hash) throw privateResultError("AI_AGENT_PRIVATE_REVIEW_REQUIRED", 422);
          const receipt = captureAgentPrivateReceipt({ ...metadata, reviewId: reviewed.reviewId, reviewPolicy: reviewed.policyVersion });
          const current = await dependencies.submissions.checkpoint(fence.userId, fence.generationId); signal.throwIfAborted();
          assertAgentPrivateBinding(captureAgentPrivateBinding(current.submission), binding);
          if (!current.recorded || current.recorded.status !== "completed") throw agentPrivateResultError();
          await dependencies.publication.assertAttempt(fence); signal.throwIfAborted();
          const saved = await dependencies.receipts.prepare(fence, receipt, dependencies.publication.storageIdentity); signal.throwIfAborted();
          if (JSON.stringify(captureAgentPrivateReceipt(saved)) !== JSON.stringify(receipt)) throw agentPrivateResultError();
          // Receipt and original publication intent have committed together before any private object write.
          return dependencies.publication.publish(fence, { bytes, contentType: receipt.contentType, expiresAt: receipt.expiresAt }, signal);
        })()]);
      } finally { clearTimeout(timer); external?.removeEventListener("abort", stop); }
    },
    async resumeOriginalObject(userId: string, generationId: string, workerId: string, leaseSeconds: number, signal: AbortSignal) {
      signal.throwIfAborted(); const receipt = await dependencies.receipts.find(userId, generationId); signal.throwIfAborted();
      if (!receipt || receipt.scopeHash !== scope || receipt.userId !== userId || receipt.generationId !== generationId) throw agentPrivateResultError();
      // Missing objects stay unresolved. This path never downloads another artifact, re-reviews or submits another task.
      return dependencies.publication.resume(userId, generationId, workerId, leaseSeconds, signal);
    },
  };
}
