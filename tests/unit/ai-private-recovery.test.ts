import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import type { PrivateRecoveryClaim } from "../../server/context/ai-private-recovery.ts";
import type { GenerationJob } from "../../server/context/ai-generation.ts";
import type { AgentSubmission } from "../../server/context/creative-agent-submission.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import { createPrivateRecoveryService } from "../../server/orchestration/ai-private-recovery-service.ts";
import type { createCreativeAgentSubmissionService } from "../../server/orchestration/creative-agent-submission-service.ts";

afterEach(() => vi.useRealTimers());
function setup(timeoutMs = 90000) {
  const claim: PrivateRecoveryClaim = { userId: randomUUID(), generationId: randomUUID(), workerId: "recovery-worker", attemptCount: 1,
    scopeHash: "a".repeat(64), token: randomUUID(), attempt: 1, hasPublication: false, hasReceipt: false };
  const repository = { claimNext: vi.fn(async (): Promise<PrivateRecoveryClaim | null> => claim), assertClaim: vi.fn(async () => {}), finish: vi.fn(async () => {}) };
  const task: CreativeAgentTask = { taskId: randomUUID(), status: "completed", providerStatus: "completed", result: null, error: null, createdAt: null, updatedAt: null };
  const submission: AgentSubmission = { ...claim, projectId: randomUUID(), idempotencyKey: randomUUID(), requestBody: "{}", requestFingerprint: "b".repeat(64), state: "bound", dispatchToken: randomUUID(), taskId: task.taskId, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
  const submissions = { observeAttempt: vi.fn<ReturnType<typeof createCreativeAgentSubmissionService>["observeAttempt"]>(async () => ({ observation: { submission, task }, recorded: { ...claim, taskId: task.taskId, status: task.status, version: 1, createdAt: submission.createdAt, observedAt: submission.updatedAt } })) };
  const bridge = { publishObservedAttempt: vi.fn(async () => ({ id: claim.generationId, status: "completed" } as GenerationJob)), resumeOriginalObject: vi.fn(async () => ({ id: claim.generationId, status: "completed" } as GenerationJob)) };
  const service = createPrivateRecoveryService(repository, submissions, bridge, { scopeHash: claim.scopeHash, workerId: claim.workerId, timeoutMs });
  return { claim, repository, task, submission, submissions, bridge, service };
}
it("checks the lease before original-task observation and checkpoints publication", async () => {
  const s = setup(); await expect(s.service.runOnce()).resolves.toEqual({ status: "completed", generationId: s.claim.generationId });
  expect(s.repository.assertClaim.mock.invocationCallOrder[0]).toBeLessThan(s.submissions.observeAttempt.mock.invocationCallOrder[0]!);
  expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "completed"); expect(s.bridge.resumeOriginalObject).not.toHaveBeenCalled();
});
it("restores the original object without another task read or download", async () => {
  const s = setup(); Object.assign(s.claim, { hasPublication: true, hasReceipt: true }); await s.service.runOnce();
  expect(s.submissions.observeAttempt).not.toHaveBeenCalled(); expect(s.bridge.publishObservedAttempt).not.toHaveBeenCalled(); expect(s.bridge.resumeOriginalObject).toHaveBeenCalled();
});
it("withholds recovery of a publication lacking original review evidence", async () => {
  const s = setup(); Object.assign(s.claim, { hasPublication: true }); await expect(s.service.runOnce()).resolves.toMatchObject({ status: "needs_review" }); expect(s.bridge.resumeOriginalObject).not.toHaveBeenCalled();
});
it.each(["queued", "processing"] as const)("persists a wait for an upstream %s task", async status => {
  const s = setup(); Object.assign(s.task, { status }); await expect(s.service.runOnce()).resolves.toMatchObject({ status: "retry_wait" }); expect(s.bridge.publishObservedAttempt).not.toHaveBeenCalled();
});
it.each(["failed", "unbound"])("preserves %s for review without generation", async mode => {
  const s = setup(); if (mode === "failed") Object.assign(s.task, { status: "failed" }); else s.submissions.observeAttempt.mockResolvedValue({ observation: { submission: { ...s.submission, state: "outcome_unknown", taskId: null }, task: null }, recorded: null });
  await expect(s.service.runOnce()).resolves.toMatchObject({ status: "needs_review" }); expect(s.bridge.publishObservedAttempt).not.toHaveBeenCalled();
});
it("caps waiting attempts instead of retrying indefinitely", async () => {
  const s = setup(); Object.assign(s.claim, { attempt: 12 }); Object.assign(s.task, { status: "processing" }); await expect(s.service.runOnce()).resolves.toMatchObject({ status: "needs_review" });
});
it("persists an unknown failure and preserves its original diagnostic", async () => {
  const s = setup(), failure = Error("unknown read"); s.submissions.observeAttempt.mockRejectedValue(failure);
  await expect(s.service.runOnce()).rejects.toBe(failure); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "retry_wait");
});
it("holds a blocked review for attention rather than downloading again", async () => {
  const s = setup(); s.bridge.publishObservedAttempt.mockRejectedValue(Object.assign(Error("blocked"), { code: "AI_AGENT_PRIVATE_REVIEW_REQUIRED" }));
  await expect(s.service.runOnce()).rejects.toThrow(); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "needs_review");
});
it("retains both execution and recovery checkpoint failures", async () => {
  const s = setup(), execution = Error("upstream"), recording = Error("database"); s.submissions.observeAttempt.mockRejectedValue(execution); s.repository.finish.mockRejectedValue(recording);
  await expect(s.service.runOnce()).rejects.toMatchObject({ errors: [execution, recording], cause: recording });
});
it.each(["timeout", "abort"])("does not publish a late observation after %s", async mode => {
  vi.useFakeTimers(); const s = setup(100), abort = new AbortController(); let release!: () => void;
  const original = await s.submissions.observeAttempt(s.claim); s.submissions.observeAttempt.mockImplementation(async () => { await new Promise<void>(resolve => { release = resolve; }); return original; });
  const pending = expect(s.service.runOnce(abort.signal)).rejects.toThrow(); for (let i = 0; i < 15; i++) await Promise.resolve();
  if (mode === "timeout") await vi.advanceTimersByTimeAsync(100); else abort.abort(); await pending; release(); for (let i = 0; i < 15; i++) await Promise.resolve();
  expect(s.bridge.publishObservedAttempt).not.toHaveBeenCalled(); expect(s.repository.finish).toHaveBeenCalledTimes(1);
});
it("a preexisting stop does not claim work", async () => { const s = setup(); await expect(s.service.runOnce(AbortSignal.abort())).rejects.toThrow(); expect(s.repository.claimNext).not.toHaveBeenCalled(); });
it("an empty queue performs no external IO", async () => { const s = setup(); s.repository.claimNext.mockResolvedValue(null); await expect(s.service.runOnce()).resolves.toEqual({ status: "idle" }); expect(s.submissions.observeAttempt).not.toHaveBeenCalled(); });
it("rejects an invalid lease before external IO", async () => { const s = setup(); s.repository.assertClaim.mockRejectedValue(Error("lease")); await expect(s.service.runOnce()).rejects.toThrow(); expect(s.submissions.observeAttempt).not.toHaveBeenCalled(); });
it.each(["scopeHash", "workerId"] as const)("rejects a claim for another %s", async field => { const s = setup(); Object.assign(s.claim, { [field]: field === "scopeHash" ? "b".repeat(64) : "other" }); await expect(s.service.runOnce()).rejects.toThrow(); expect(s.submissions.observeAttempt).not.toHaveBeenCalled(); });

it.each(["AI_PRIVATE_STORAGE_IDENTITY_REQUIRED", "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH"])("holds storage ownership failure %s for review", async code => {
  const s = setup(); s.bridge.publishObservedAttempt.mockRejectedValue(Object.assign(Error("storage ownership"), { code }));
  await expect(s.service.runOnce()).rejects.toThrow(); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "needs_review");
});
