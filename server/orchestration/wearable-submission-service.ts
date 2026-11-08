import { captureAgentFence, requireAgentScope } from "../context/creative-agent-submission.ts";
import { requireCreativeAgentId } from "../context/creative-agent-task.ts";
import type { GenerationAttemptFence } from "../context/ai-generation.ts";
import { displayRequestFingerprint, displaySubmissionError, type DisplayAgentPort, type DisplaySubmission,
  type DisplaySubmissionRepository } from "../context/display-agent-submission.ts";
import { captureWearableIntent, type WearableIntent } from "../context/wearable-display.ts";
import { validateWearableSubmission } from "../context/wearable-submission.ts";
import type { createWearablePreparationService } from "./wearable-preparation-service.ts";

/** Wearable support must be independently advertised by both generation and review providers. */
export interface WearableDisplayAgentPort extends DisplayAgentPort {
  preflightWearableDisplay(): Promise<void>;
}

/** Candidate orchestration; the host must explicitly wire a capability-checked agent and repository. */
export function createWearableSubmissionService(repository: DisplaySubmissionRepository,
  preparation: Pick<ReturnType<typeof createWearablePreparationService>, "prepare" | "assertModelAccess">, agent: WearableDisplayAgentPort) {
  const scopeHash = requireAgentScope(agent.submissionScope);
  function verify(row: DisplaySubmission, userId: string, generationId: string) {
    validateWearableSubmission(row, userId);
    if (row.userId !== userId || row.generationId !== generationId || row.scopeHash !== scopeHash)
      throw displaySubmissionError();
    return Object.freeze({ ...row });
  }
  return {
    async submit(value: GenerationAttemptFence, input: WearableIntent) {
      const fence = captureAgentFence(value), intent = captureWearableIntent(input), intentJson = JSON.stringify(intent);
      const prior = await repository.find(fence.userId, fence.generationId);
      let prepared: DisplaySubmission;
      if (prior) {
        prepared = verify(prior, fence.userId, fence.generationId);
        if (prepared.intentJson !== intentJson) throw displaySubmissionError("AI_DISPLAY_INTENT_CONFLICT");
      } else {
        await agent.preflightSubmission();
        await agent.preflightWearableDisplay();
        const command = await preparation.prepare(fence.userId, fence.generationId, intent);
        prepared = await repository.prepare(fence, { scopeHash, idempotencyKey: fence.generationId, intentJson,
          requestBody: command.body, requestFingerprint: displayRequestFingerprint(command.body),
          designReferenceExpiresAt: command.designReferenceExpiresAt });
      }
      if (prepared.state !== "prepared") return { submission: prepared, dispatched: false };
      if (Date.parse(prepared.designReferenceExpiresAt) <= Date.now()) throw displaySubmissionError("AI_DISPLAY_DESIGN_REFERENCE_EXPIRED");
      await agent.preflightSubmission();
      await agent.preflightWearableDisplay();
      await preparation.assertModelAccess(fence.userId, intent.modelId);
      if (Date.parse(prepared.designReferenceExpiresAt) <= Date.now()) throw displaySubmissionError("AI_DISPLAY_DESIGN_REFERENCE_EXPIRED");
      const claimed = await repository.claim(fence, scopeHash);
      if (!claimed.dispatchToken) return { submission: claimed.submission, dispatched: false };
      try {
        const task = await agent.createTask(verify(claimed.submission, fence.userId, fence.generationId));
        const submission = await repository.bind(fence.userId, fence.generationId, claimed.dispatchToken,
          requireCreativeAgentId(task.taskId, "展示任务"));
        return { submission, dispatched: true };
      } catch (cause) {
        let recoveryCause: unknown;
        try { await repository.markUnknown(fence.userId, fence.generationId, claimed.dispatchToken); } catch (error) { recoveryCause = error; }
        const error = displaySubmissionError("AI_DISPLAY_SUBMISSION_OUTCOME_UNKNOWN", 503);
        Object.defineProperty(error, "cause", { value: recoveryCause === undefined ? cause : new AggregateError([cause, recoveryCause]) });
        throw error;
      }
    },
    async reconcile(user: string, generation: string, signal?: AbortSignal) {
      const userId = requireCreativeAgentId(user, "用户"), generationId = requireCreativeAgentId(generation, "展示生成任务");
      signal?.throwIfAborted(); const row = await repository.find(userId, generationId); signal?.throwIfAborted();
      if (!row) throw displaySubmissionError("AI_DISPLAY_SUBMISSION_NOT_FOUND", 404);
      const original = verify(row, userId, generationId);
      if (original.state === "prepared") return { submission: original, task: null };
      const task = await agent.findSubmission(original, signal); signal?.throwIfAborted();
      if (!task) return { submission: original, task: null };
      const submission = await repository.bind(userId, generationId,
        requireCreativeAgentId(original.dispatchToken, "派发凭据"), task.taskId);
      return { submission, task };
    },
  };
}
