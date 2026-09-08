import { syntheticStorageIdentity } from "../fixtures/private-result-s3.ts";
import { createHash, randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import type { PrivateCleanupClaim } from "../../server/context/ai-private-cleanup.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

const bytes = Buffer.from("synthetic cleanup object"), descriptor = { storageIdentity: syntheticStorageIdentity, userId: randomUUID(), generationId: randomUUID(), sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00.000Z" };
const key = privateResultKey(descriptor), signal = () => new AbortController().signal;
const stores: ReturnType<typeof syntheticPrivateS3>[] = [];
function storage() { const s = syntheticPrivateS3(5000); stores.push(s); return s; }
afterEach(() => { stores.splice(0).forEach(s => s.storage.close()); vi.useRealTimers(); });
it("deletes the exact private object with signed SDK commands and verifies absence", async () => {
  const s = storage(); await s.storage.write(descriptor, bytes, { signal: signal() });
  expect(await s.storage.remove(key, signal(), syntheticStorageIdentity)).toEqual({ objectKey: key, outcome: "absence_observed" }); expect(s.objects.size).toBe(0);
  const removed = s.calls.filter(c => c.operation === "delete"); expect(removed).toHaveLength(1); expect(removed[0]!.request.path).toBe(`/${s.config.bucket}/${key}`);
  expect(removed[0]!.request.headers.authorization).toMatch(/^AWS4-HMAC-SHA256/u); expect(removed[0]!.request.headers["x-amz-expected-bucket-owner"]).toBe(s.config.expectedBucketOwner);
  expect(s.calls.filter(c => c.operation === "versioning")).toHaveLength(4); expect(s.calls.filter(c => c.operation === "head")).toHaveLength(1);
});
it("accepts authenticated absence of an already missing exact object", async () => { const s = storage(); await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).resolves.toMatchObject({ outcome: "absence_observed" }); });
it.each(["Enabled", "Suspended", "unknown"])("refuses %s versioning before deletion", async value => {
  const s = storage(); s.controls.versioning = value; await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toThrow(); expect(s.calls.some(c => c.operation === "delete")).toBe(false);
});
it.each(["public", "block", "ownership"])("refuses invalid bucket %s policy", async field => {
  const s = storage(); if (field === "public") s.controls.public = true; if (field === "block") s.controls.block = false; if (field === "ownership") s.controls.ownership = "ObjectWriter";
  await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toThrow(); expect(s.calls.some(c => c.operation === "delete")).toBe(false);
});
it.each([403, 500])("does not turn delete failure %s into success or automatic retry", async status => {
  const s = storage(); s.controls.deleteStatus = status; await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toThrow(); expect(s.calls.filter(c => c.operation === "delete")).toHaveLength(1); expect(s.calls.some(c => c.operation === "head")).toBe(false);
});
it("rejects a delete marker instead of reporting physical cleanup", async () => { const s = storage(); s.controls.deleteMarker = true; await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toThrow(); });
it("does not report absence while HEAD still finds the object", async () => {
  const s = storage(); await s.storage.write(descriptor, bytes, { signal: signal() }); s.controls.retainOnDelete = true;
  await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toMatchObject({ code: "AI_PRIVATE_CLEANUP_OBJECT_STILL_PRESENT" }); expect(s.objects.size).toBe(1);
});
it("does not treat HEAD forbidden as absence", async () => { const s = storage(); s.controls.headStatus = 403; await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toThrow(); });
it("rechecks versioning after deletion before returning an observation", async () => {
  const s = storage(); s.controls.before = async operation => { if (operation === "head") s.controls.versioning = "Enabled"; }; await expect(s.storage.remove(key, signal(), syntheticStorageIdentity)).rejects.toThrow();
});
it.each(["", "ai-private-results/", "public/object.png", key + "?versionId=other"])("rejects unsafe cleanup target %s without IO", async target => {
  const s = storage(); await expect(s.storage.remove(target, signal(), syntheticStorageIdentity)).rejects.toThrow(); expect(s.calls).toEqual([]);
});
function service(timeout = 30000) {
  const claim: PrivateCleanupClaim = { storageIdentity: syntheticStorageIdentity, userId: descriptor.userId, generationId: descriptor.generationId, objectKey: key, token: randomUUID(), workerId: "cleanup-worker" };
  const repository = { claimNext: vi.fn(async (): Promise<PrivateCleanupClaim | null> => claim), assertClaim: vi.fn(async () => {}), finish: vi.fn(async (received: PrivateCleanupClaim, outcome: "absence_observed" | "retry") => { expect(received.token).toBe(claim.token); expect(["absence_observed", "retry"]).toContain(outcome); }) };
  const cleaner = { storageIdentity: syntheticStorageIdentity, remove: vi.fn(async () => ({ objectKey: key, outcome: "absence_observed" as const })) };
  return { claim, repository, cleaner, worker: createPrivateCleanupService(repository, cleaner, timeout) };
}
it("records absence after claim validation and a confirmed receipt", async () => {
  const s = service(); await s.worker.processNext("cleanup-worker", 60);
  expect(s.repository.assertClaim.mock.invocationCallOrder[0]).toBeLessThan(s.cleaner.remove.mock.invocationCallOrder[0]!); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "absence_observed");
});
it("does no IO if nothing is eligible", async () => { const s = service(); s.repository.claimNext.mockResolvedValue(null); expect(await s.worker.processNext("cleanup-worker", 60)).toBeNull(); expect(s.cleaner.remove).not.toHaveBeenCalled(); });
it("does not delete under an invalidated lease", async () => { const s = service(); s.repository.assertClaim.mockRejectedValue(Error("lease expired")); await expect(s.worker.processNext("cleanup-worker", 60)).rejects.toThrow(); expect(s.cleaner.remove).not.toHaveBeenCalled(); });
it("lost DELETE reply records retry, not absence", async () => { const s = service(); s.cleaner.remove.mockRejectedValue(Error("lost reply")); await expect(s.worker.processNext("cleanup-worker", 60)).rejects.toThrow(); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "retry"); });
it("rejects a mismatched cleanup receipt", async () => { const s = service(); s.cleaner.remove.mockResolvedValue({ objectKey: key + "other", outcome: "absence_observed" }); await expect(s.worker.processNext("cleanup-worker", 60)).rejects.toThrow(); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "retry"); });
it.each(["cancel", "timeout"])("handles %s without accepting a late acknowledgement", async action => {
  vi.useFakeTimers(); const s = service(1000), abort = new AbortController(); let resolve!: (value: { objectKey: string; outcome: "absence_observed" }) => void;
  s.cleaner.remove.mockImplementation(() => new Promise(done => { resolve = done; })); const pending = expect(s.worker.processNext("cleanup-worker", 60, abort.signal)).rejects.toThrow();
  for (let i = 0; i < 15; i++) await Promise.resolve(); if (action === "cancel") abort.abort(); else await vi.advanceTimersByTimeAsync(1000); await pending;
  resolve({ objectKey: key, outcome: "absence_observed" }); for (let i = 0; i < 15; i++) await Promise.resolve();
  expect(s.repository.finish).toHaveBeenCalledTimes(1); expect(s.repository.finish).toHaveBeenCalledWith(s.claim, "retry");
});
it("preserves storage and recovery-write failures together", async () => {
  const s = service(); s.cleaner.remove.mockRejectedValue(Error("storage failure")); s.repository.finish.mockRejectedValue(Error("database failure")); await expect(s.worker.processNext("cleanup-worker", 60)).rejects.toBeInstanceOf(AggregateError);
});
