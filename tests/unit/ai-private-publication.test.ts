import { syntheticStorageIdentity } from "../fixtures/private-result-s3.ts";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { generationFingerprint, type GenerationJob } from "../../server/context/ai-generation.ts";
import { GENERATION_SAFETY_POLICY_VERSION } from "../../server/context/ai-generation-safety-text.ts";
import { privateResultKey, type PrivateResultStore } from "../../server/context/ai-private-result.ts";
import type { PrivatePublicationRepository } from "../../server/context/ai-private-publication.ts";
import { createPrivatePublicationService } from "../../server/orchestration/ai-private-publication-service.ts";
import { createPrivateGenerationWorker, type PrivateGenerationEngine } from "../../server/orchestration/ai-private-generation-worker.ts";

const fence = { generationId: randomUUID(), userId: randomUUID(), workerId: "private-worker", attemptCount: 1 };
const bytes = Buffer.from("synthetic private worker content"), output = { bytes, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00.000Z" };
const value = { storageIdentity: syntheticStorageIdentity, ...fence, ...output, sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, provider: "synthetic", model: "synthetic" };
const job: GenerationJob = { id: fence.generationId, user_id: fence.userId, project_id: null, kind: "product", status: "processing", provider: "synthetic", model: "synthetic", mode: "live", prompt: "synthetic", input: {}, input_fingerprint: "a".repeat(64), billing_price_version: "synthetic", estimated_credits: 1, provider_invoked: false, attempt_count: 1, max_attempts: 3, available_at: value.expiresAt, lease_owner: fence.workerId, lease_until: value.expiresAt, image_url: null, storage_path: null, error_code: null, error_message: null, retryable: true, cancel_requested_at: null, started_at: value.expiresAt, completed_at: null, created_at: value.expiresAt, updated_at: value.expiresAt };
const signal = () => new AbortController().signal;
function setup() {
  const repository: PrivatePublicationRepository = { assertAttempt: vi.fn(async () => {}), prepare: vi.fn(async () => value), find: vi.fn(async () => value), complete: vi.fn(async () => job), acquire: vi.fn(async () => fence) };
  const storage: PrivateResultStore = { storageIdentity: syntheticStorageIdentity, write: vi.fn(async () => ({ ...value, objectKey: privateResultKey(value) })), read: vi.fn(async () => bytes) };
  const publication = createPrivatePublicationService(repository, storage);
  return { repository, storage, publication };
}
afterEach(() => vi.useRealTimers());
it("persists the original descriptor before upload and only then commits completion", async () => {
  const s = setup(); await s.publication.publish(fence, output, signal());
  expect(vi.mocked(s.repository.prepare).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(s.storage.write).mock.invocationCallOrder[0]!);
  expect(vi.mocked(s.storage.write).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(s.repository.complete).mock.invocationCallOrder[0]!);
  expect(s.repository.prepare).toHaveBeenCalledWith(fence, expect.not.objectContaining({ bytes: expect.anything() }));
});
it("resumes by reading the original object without another PUT", async () => {
  const s = setup(); await s.publication.resume(fence.userId, fence.generationId, fence.workerId, 60, signal());
  expect(s.storage.write).not.toHaveBeenCalled(); expect(s.storage.read).toHaveBeenCalledWith(privateResultKey(value), expect.anything()); expect(s.repository.complete).toHaveBeenCalledWith(fence);
});
it.each(["owner", "hash", "length", "expiry"])("rejects a mismatched stored write receipt: %s", async field => {
  const s = setup(), receipt = { ...value, objectKey: privateResultKey(value) };
  if (field === "owner") receipt.userId = randomUUID(); if (field === "hash") receipt.sha256 = "f".repeat(64); if (field === "length") receipt.byteLength++; if (field === "expiry") receipt.expiresAt = "2028-01-01T00:00:00.000Z";
  vi.mocked(s.storage.write).mockResolvedValue(receipt);
  await expect(s.publication.publish(fence, output, signal())).rejects.toThrow(); expect(s.repository.complete).not.toHaveBeenCalled();
});
it("rejects a publication intent belonging to another attempt before object IO", async () => {
  const s = setup(); vi.mocked(s.repository.prepare).mockResolvedValue({ ...value, attemptCount: 2 });
  await expect(s.publication.publish(fence, output, signal())).rejects.toThrow(); expect(s.storage.write).not.toHaveBeenCalled();
});
it("does not complete when storage outcome is unknown", async () => {
  const s = setup(); vi.mocked(s.storage.write).mockRejectedValue(new Error("synthetic lost response"));
  await expect(s.publication.publish(fence, output, signal())).rejects.toThrow(); expect(s.repository.complete).not.toHaveBeenCalled();
});
it("keeps the original validated bytes even if the caller mutates its buffer during preparation", async () => {
  const s = setup(), mutable = Buffer.from(bytes); vi.mocked(s.repository.prepare).mockImplementation(async () => { mutable.fill(1); return value; });
  await s.publication.publish(fence, { ...output, bytes: mutable }, signal()); expect(vi.mocked(s.storage.write).mock.calls[0]![1]).toEqual(bytes);
});
it("does not publish after cancellation during object IO", async () => {
  const s = setup(), controller = new AbortController(); vi.mocked(s.storage.write).mockImplementation(async () => { controller.abort(); return { ...value, objectKey: privateResultKey(value) }; });
  await expect(s.publication.publish(fence, output, controller.signal)).rejects.toThrow(); expect(s.repository.complete).not.toHaveBeenCalled();
});
it.each([Buffer.alloc(bytes.length, 1), Buffer.alloc(0)])("revalidates resumed bytes before completion (%#)", async bad => {
  const s = setup(); vi.mocked(s.storage.read).mockResolvedValue(bad);
  await expect(s.publication.resume(fence.userId, fence.generationId, fence.workerId, 60, signal())).rejects.toThrow(); expect(s.repository.complete).not.toHaveBeenCalled();
});
it("rejects resume identity substitution before storage access", async () => {
  const s = setup(); vi.mocked(s.repository.acquire).mockResolvedValue({ ...fence, userId: randomUUID() });
  await expect(s.publication.resume(fence.userId, fence.generationId, fence.workerId, 60, signal())).rejects.toThrow(); expect(s.storage.read).not.toHaveBeenCalled();
});
function workerSetup() {
  const s = setup();
  // This unit boundary supplies only methods used by the candidate; PG contracts use the full main repository.
  const methods = { claimNext: vi.fn(async (): Promise<GenerationJob | null> => job), recordSafety: vi.fn(async () => {}), markProviderInvoked: vi.fn(async () => {}), fail: vi.fn(), complete: vi.fn() };
  const engine = { generate: vi.fn<PrivateGenerationEngine["generate"]>(async () => output) };
  const worker = createPrivateGenerationWorker(methods, engine, s.publication, 100);
  return { ...s, methods, engine, worker };
}
it("connects the main claim/safety/invocation pipeline to private publication", async () => {
  const s = workerSetup(); await s.worker.processNext(fence.workerId, 60);
  expect(s.repository.assertAttempt).toHaveBeenCalledTimes(2); expect(s.methods.markProviderInvoked).toHaveBeenCalledWith(fence);
  expect(s.engine.generate).toHaveBeenCalledOnce(); expect(s.repository.complete).toHaveBeenCalledOnce(); expect(s.methods.complete).not.toHaveBeenCalled();
});
it("does not fall back to generic fail/requeue after upload failure", async () => {
  const s = workerSetup(); vi.mocked(s.storage.write).mockRejectedValue(new Error("synthetic storage failure"));
  await expect(s.worker.processNext(fence.workerId, 60)).rejects.toMatchObject({ code: "AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED", retryable: false });
  expect(s.methods.fail).not.toHaveBeenCalled(); expect(s.repository.complete).not.toHaveBeenCalled();
});
it("bounds a provider hang and ignores its late output", async () => {
  vi.useFakeTimers(); const s = workerSetup(); let release!: (result: typeof output) => void;
  s.engine.generate.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  const promise = s.worker.processNext(fence.workerId, 60), assertion = expect(promise).rejects.toMatchObject({ code: "AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED" });
  await vi.advanceTimersByTimeAsync(101); await assertion; release(output); await vi.advanceTimersByTimeAsync(1);
  expect(s.engine.generate.mock.calls[0]![1].aborted).toBe(true); expect(s.repository.prepare).not.toHaveBeenCalled(); expect(s.methods.fail).not.toHaveBeenCalled();
});
it("refuses a stale fence before marking provider invocation", async () => {
  const s = workerSetup(); vi.mocked(s.repository.assertAttempt).mockRejectedValue(new Error("synthetic stale lease"));
  await expect(s.worker.processNext(fence.workerId, 60)).rejects.toThrow(); expect(s.methods.markProviderInvoked).not.toHaveBeenCalled(); expect(s.engine.generate).not.toHaveBeenCalled();
});
it("does not invoke the provider for a safety review decision", async () => {
  const s = workerSetup(), input = { prompt: "synthetic forged celebrity endorsement" };
  const fingerprint = generationFingerprint(input);
  s.methods.claimNext.mockResolvedValue({ ...job, prompt: input.prompt, input, input_fingerprint: fingerprint });
  await expect(s.worker.processNext(fence.workerId, 60)).rejects.toMatchObject({
    code: "AI_PRIVATE_PUBLICATION_RECOVERY_REQUIRED", statusCode: 503, retryable: false,
    cause: { code: "AI_PRIVATE_WORKER_SAFETY_REVIEW_REQUIRED", statusCode: 422 },
  });
  expect(s.methods.recordSafety).toHaveBeenCalledOnce();
  expect(s.methods.recordSafety).toHaveBeenCalledWith(fence.userId, fence.generationId, "product_worker", "worker", {
    decision: "review", categories: ["ip_or_likeness"], ruleIds: ["safe-101"],
    policyVersion: GENERATION_SAFETY_POLICY_VERSION, fingerprint,
  });
  expect(s.repository.assertAttempt).not.toHaveBeenCalled();
  expect(s.methods.markProviderInvoked).not.toHaveBeenCalled();
  expect(s.engine.generate).not.toHaveBeenCalled();
  expect(s.repository.prepare).not.toHaveBeenCalled();
  expect(s.storage.write).not.toHaveBeenCalled();
  expect(s.repository.complete).not.toHaveBeenCalled();
  expect(s.methods.fail).not.toHaveBeenCalled();
});
it("leaves an empty queue alone", async () => {
  const s = workerSetup(); s.methods.claimNext.mockResolvedValue(null); expect(await s.worker.processNext(fence.workerId, 60)).toBeNull(); expect(s.engine.generate).not.toHaveBeenCalled();
});
