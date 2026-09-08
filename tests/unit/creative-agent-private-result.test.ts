import { createHash, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { captureAgentSubmission, type AgentSubmission, type AgentTaskObservation } from "../../server/context/creative-agent-submission.ts";
import { captureAgentPrivateBinding, type AgentPrivateArtifact, type AgentPrivateReceipt } from "../../server/context/creative-agent-private-result.ts";
import type { CreativeAgentTask } from "../../server/context/creative-agent-task.ts";
import type { GenerationJob } from "../../server/context/ai-generation.ts";
import { createCreativeAgentPrivateResultService } from "../../server/orchestration/creative-agent-private-result-service.ts";

function setup(timeout = 60000) {
  const fence = { userId: randomUUID(), generationId: randomUUID(), workerId: "agent-private-worker", attemptCount: 1 }, projectId = randomUUID(), scope = "a".repeat(64);
  const command = captureAgentSubmission(scope, fence.userId, { project_id: projectId, idempotency_key: randomUUID(), creative: { text: "synthetic" } });
  const submission: AgentSubmission = { ...command, ...fence, projectId, state: "bound", dispatchToken: randomUUID(), taskId: randomUUID(), createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z" };
  const binding = captureAgentPrivateBinding(submission), bytes = Buffer.from("synthetic private artifact");
  const artifact: AgentPrivateArtifact = { ...binding, bytes, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png", expiresAt: "2027-01-01T00:00:00.000Z", artifactId: "artifact-1", providerRequestId: "provider-request-1" };
  const task: CreativeAgentTask = { taskId: binding.taskId, status: "completed", providerStatus: "completed", result: { opaque: "not a trusted URL" }, error: null, createdAt: null, updatedAt: null };
  const record: AgentTaskObservation = { ...fence, scopeHash: scope, taskId: binding.taskId, status: "completed", version: 1, createdAt: submission.createdAt, observedAt: submission.createdAt };
  const submissions = { observeAttempt: vi.fn(async () => ({ observation: { submission, task }, recorded: record })), checkpoint: vi.fn(async () => ({ submission, recorded: record, source: "persisted_observation" as const })) };
  const artifacts = { scopeHash: scope, read: vi.fn(async () => artifact) };
  const review = { review: vi.fn(async (metadata: Omit<AgentPrivateArtifact, "bytes">, content: Uint8Array, signal: AbortSignal) => {
    signal.throwIfAborted(); expect(content.byteLength).toBe(metadata.byteLength);
    return { decision: "allow" as "allow" | "review" | "block", sha256: metadata.sha256, reviewId: "review-1", policyVersion: "policy-1" };
  }) };
  const receipts = { prepare: vi.fn(async (_fence: typeof fence, receipt: AgentPrivateReceipt) => receipt), find: vi.fn(async (): Promise<AgentPrivateReceipt | null> => null) };
  const publication = { storageIdentity: "s3-v1:" + "a".repeat(64), assertAttempt: vi.fn(async () => {}), publish: vi.fn(async () => ({ status: "completed" }) as GenerationJob), resume: vi.fn(async () => ({ status: "completed" }) as GenerationJob) };
  const service = createCreativeAgentPrivateResultService({ submissions, artifacts, review, receipts, publication }, timeout);
  return { fence, submission, task, record, artifact, submissions, artifacts, review, receipts, publication, service };
}
afterEach(() => vi.useRealTimers());
it("binds the original command, downloads then reviews the exact hash, persists evidence before publication", async () => {
  const s = setup(); await s.service.publishObservedAttempt(s.fence);
  expect(s.artifacts.read).toHaveBeenCalledWith(s.submission, s.task, expect.any(AbortSignal));
  expect(s.review.review).toHaveBeenCalledWith(expect.objectContaining({ sha256: s.artifact.sha256, taskId: s.task.taskId }), s.artifact.bytes, expect.any(AbortSignal));
  expect(s.receipts.prepare.mock.calls[0]![1]).toMatchObject({ artifactId: "artifact-1", providerRequestId: "provider-request-1", reviewId: "review-1", reviewPolicy: "policy-1" });
  expect(s.receipts.prepare.mock.calls[0]![1]).not.toHaveProperty("bytes"); expect(s.receipts.prepare.mock.calls[0]![1]).not.toHaveProperty("result");
  expect(s.receipts.prepare.mock.invocationCallOrder[0]).toBeLessThan(s.publication.publish.mock.invocationCallOrder[0]!);
});
it.each(["userId", "generationId", "projectId", "taskId", "scopeHash", "idempotencyKey", "requestFingerprint"] as const)("rejects mismatched artifact binding %s before review", async field => {
  const s = setup(); s.artifacts.read.mockResolvedValue({ ...s.artifact, [field]: field.endsWith("Hash") || field === "requestFingerprint" ? "b".repeat(64) : randomUUID() });
  await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.review.review).not.toHaveBeenCalled(); expect(s.publication.publish).not.toHaveBeenCalled();
});
it.each(["hash", "size", "type", "expiry", "url-reference"])("rejects invalid artifact metadata %s", async field => {
  const s = setup(), artifact = { ...s.artifact };
  if (field === "hash") artifact.sha256 = "b".repeat(64);
  if (field === "size") artifact.byteLength++;
  if (field === "type") Object.assign(artifact, { contentType: "text/html" });
  if (field === "expiry") artifact.expiresAt = "2020-01-01T00:00:00.000Z";
  if (field === "url-reference") artifact.artifactId = "https://external.invalid/secret";
  s.artifacts.read.mockResolvedValue(artifact); await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.review.review).not.toHaveBeenCalled();
});
it.each(["block", "review", "wrong-hash"])("withholds publication after %s review", async decision => {
  const s = setup(); s.review.review.mockResolvedValue({ decision: decision === "wrong-hash" ? "allow" : decision as "block" | "review", sha256: decision === "wrong-hash" ? "b".repeat(64) : s.artifact.sha256, reviewId: "review-1", policyVersion: "policy-1" });
  await expect(s.service.publishObservedAttempt(s.fence)).rejects.toMatchObject({ code: "AI_AGENT_PRIVATE_REVIEW_REQUIRED" }); expect(s.receipts.prepare).not.toHaveBeenCalled(); expect(s.publication.publish).not.toHaveBeenCalled();
});
it.each(["queued", "failed", "unbound", "wrong-record", "wrong-command"])("does not download an unqualified original task (%s)", async kind => {
  const s = setup();
  if (kind === "queued" || kind === "failed") Object.assign(s.task, { status: kind });
  if (kind === "unbound") Object.assign(s.submission, { state: "outcome_unknown", taskId: null });
  if (kind === "wrong-record") Object.assign(s.record, { attemptCount: 2 });
  if (kind === "wrong-command") Object.assign(s.submission, { requestBody: "{}" });
  await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.artifacts.read).not.toHaveBeenCalled(); expect(s.publication.publish).not.toHaveBeenCalled();
});
it("copies bytes before asynchronous review and does not publish the reviewer's mutation", async () => {
  const s = setup(), original = Buffer.from(s.artifact.bytes);
  s.review.review.mockImplementation(async (...args) => { const bytes = args[1]; bytes.fill(1); s.artifact.bytes.fill(2); return { decision: "allow", sha256: s.artifact.sha256, reviewId: "review-1", policyVersion: "policy-1" }; });
  await s.service.publishObservedAttempt(s.fence); expect(s.publication.publish).toHaveBeenCalledWith(s.fence, expect.objectContaining({ bytes: original }), expect.any(AbortSignal));
});
it("does not publish if the durable binding changes during review", async () => {
  const s = setup(); s.submissions.checkpoint.mockResolvedValue({ submission: { ...s.submission, taskId: randomUUID() }, recorded: s.record, source: "persisted_observation" });
  await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.receipts.prepare).not.toHaveBeenCalled();
});
it("does not upload if the receipt transaction fails", async () => {
  const s = setup(); s.receipts.prepare.mockRejectedValue(Error("synthetic database failure")); await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.publication.publish).not.toHaveBeenCalled();
});
it("does not publish a different receipt returned by persistence", async () => {
  const s = setup(); s.receipts.prepare.mockImplementation(async (_fence, receipt) => ({ ...receipt, artifactId: "changed" }));
  await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.publication.publish).not.toHaveBeenCalled();
});
it.each(["cancel", "timeout"])("stops an uncooperative artifact read on %s and discards late bytes", async action => {
  vi.useFakeTimers(); const s = setup(1000), external = new AbortController(); let resolve!: (value: AgentPrivateArtifact) => void;
  s.artifacts.read.mockImplementation(() => new Promise(done => { resolve = done; }));
  const pending = expect(s.service.publishObservedAttempt(s.fence, external.signal)).rejects.toMatchObject({ code: "AI_AGENT_PRIVATE_RESULT_RECOVERY_REQUIRED" });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  if (action === "cancel") external.abort(); else await vi.advanceTimersByTimeAsync(1000);
  await pending; resolve(s.artifact); for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(s.review.review).not.toHaveBeenCalled(); expect(s.publication.publish).not.toHaveBeenCalled();
});
it("checks revocation/lease again after review before preparing evidence", async () => {
  const s = setup(); s.publication.assertAttempt.mockResolvedValueOnce().mockResolvedValueOnce().mockResolvedValueOnce().mockRejectedValue(Error("revoked"));
  await expect(s.service.publishObservedAttempt(s.fence)).rejects.toThrow(); expect(s.receipts.prepare).not.toHaveBeenCalled();
});
it("resumes only the saved original object and never re-queries or re-downloads upstream", async () => {
  const s = setup(); await s.service.publishObservedAttempt(s.fence); s.receipts.find.mockResolvedValue(s.receipts.prepare.mock.calls[0]![1]);
  s.submissions.observeAttempt.mockClear(); s.artifacts.read.mockClear(); s.review.review.mockClear();
  await s.service.resumeOriginalObject(s.fence.userId, s.fence.generationId, "replacement-worker", 60, new AbortController().signal);
  expect(s.publication.resume).toHaveBeenCalledOnce(); expect(s.submissions.observeAttempt).not.toHaveBeenCalled(); expect(s.artifacts.read).not.toHaveBeenCalled(); expect(s.review.review).not.toHaveBeenCalled();
});
it("does not turn missing receipt evidence into an original-object recovery", async () => {
  const s = setup(); await expect(s.service.resumeOriginalObject(s.fence.userId, s.fence.generationId, s.fence.workerId, 60, new AbortController().signal)).rejects.toThrow(); expect(s.publication.resume).not.toHaveBeenCalled();
});
