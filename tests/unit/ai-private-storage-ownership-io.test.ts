import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { createPrivateResultStorage } from "../../server/engines/ai-private-result-storage.ts";
import { createPrivateCleanupService } from "../../server/orchestration/ai-private-cleanup-service.ts";
import { privateResultKey } from "../../server/context/ai-private-result.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";

it("rejects missing identity at every SDK boundary without even querying bucket policy", async () => {
  const s = syntheticPrivateS3(), bytes = Buffer.from("synthetic");
  const value = { userId: randomUUID(), generationId: randomUUID(), sha256: createHash("sha256").update(bytes).digest("hex"), byteLength: bytes.length, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00Z" };
  const signal = new AbortController().signal;
  try {
    await expect(s.storage.write(value, bytes, { signal })).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_REQUIRED" });
    await expect(s.storage.read(privateResultKey(value), { signal, maxBytes: bytes.length })).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_REQUIRED" });
    await expect(s.storage.remove(privateResultKey(value), signal)).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_REQUIRED" });
    expect(s.calls).toHaveLength(0);
  } finally { s.storage.close(); }
});
it("captures destination configuration and exposes an immutable identity across caller mutation", async () => {
  const s = syntheticPrivateS3(5000), config = { ...s.config }, storage = createPrivateResultStorage(config, s.handler);
  const identity = storage.storageIdentity, signal = new AbortController().signal;
  const value = { storageIdentity: identity, userId: randomUUID(), generationId: randomUUID(), sha256: "a".repeat(64), byteLength: 1, contentType: "image/png" as const, expiresAt: "2027-01-01T00:00:00Z" };
  try {
    config.bucket = "changed-bucket"; config.endpoint = "https://changed.invalid"; config.expectedBucketOwner = "123456789013";
    expect(() => Object.assign(storage, { storageIdentity: "s3-v1:" + "b".repeat(64) })).toThrow();
    await storage.remove(privateResultKey(value), signal, identity);
    expect(s.calls.every(c => c.request.path.startsWith("/synthetic-ai-private"))).toBe(true);
    expect(s.calls.filter(c => c.operation !== "owner-challenge").every(c => c.request.headers["x-amz-expected-bucket-owner"] === "123456789012")).toBe(true);
  } finally { storage.close(); s.storage.close(); }
});
it("records cleanup drift as retry without deletion or absence acknowledgement", async () => {
  const identity = "s3-v1:" + "a".repeat(64), userId = randomUUID(), generationId = randomUUID();
  const claim = { storageIdentity: identity, userId, generationId, objectKey: `ai-private-results/${userId}/${generationId}/${"c".repeat(64)}.png`, token: randomUUID(), workerId: "c-cleanup" };
  const repository = { claimNext: vi.fn(async () => claim), assertClaim: vi.fn(async () => {}), finish: vi.fn(async () => {}) };
  const storage = { storageIdentity: "s3-v1:" + "b".repeat(64), remove: vi.fn(async () => ({ objectKey: claim.objectKey, outcome: "absence_observed" as const })) };
  await expect(createPrivateCleanupService(repository, storage).processNext("c-cleanup", 120)).rejects.toMatchObject({ code: "AI_PRIVATE_STORAGE_IDENTITY_MISMATCH" });
  expect(storage.remove).not.toHaveBeenCalled(); expect(repository.finish).toHaveBeenCalledWith(claim, "retry");
});
