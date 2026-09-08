import { assertPrivateStorageIdentity, requirePrivateStorageIdentity } from "../context/ai-private-storage-identity.ts";
import { createHash } from "node:crypto";
import { isUint8Array } from "node:util/types";
import type { GenerationAttemptFence } from "../context/ai-generation.ts";
import { AI_PRIVATE_RESULT_MAX_BYTES, privateResultError, privateResultKey, validatePrivateResult, type PrivateResultStore } from "../context/ai-private-result.ts";
import { privatePublicationFence, type PrivateGeneratedContent, type PrivatePublicationRepository } from "../context/ai-private-publication.ts";

const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const invalid = () => privateResultError("AI_PRIVATE_PUBLICATION_CONTENT_INVALID", 502);
const check = (signal: AbortSignal) => { if (signal.aborted) throw privateResultError("AI_PRIVATE_RESULT_STOPPED", 499); };
export function createPrivatePublicationService(repository: PrivatePublicationRepository, storage: PrivateResultStore) {
  return {
    get storageIdentity() { return requirePrivateStorageIdentity(storage.storageIdentity); },
    assertAttempt: (fence: GenerationAttemptFence) => repository.assertAttempt(privatePublicationFence(fence)),
    async publish(inputFence: GenerationAttemptFence, result: PrivateGeneratedContent, signal: AbortSignal) {
      check(signal); const fence = privatePublicationFence(inputFence);
      if (!isUint8Array(result.bytes) || result.bytes.byteLength < 1 || result.bytes.byteLength > AI_PRIVATE_RESULT_MAX_BYTES) throw invalid();
      const bytes = Buffer.from(result.bytes);
      const descriptor = validatePrivateResult({ storageIdentity: requirePrivateStorageIdentity(storage.storageIdentity), ...fence, sha256: digest(bytes), byteLength: bytes.length, contentType: result.contentType, expiresAt: result.expiresAt });
      const prepared = await repository.prepare(fence, descriptor); check(signal);
      assertPrivateStorageIdentity(prepared.storageIdentity, descriptor.storageIdentity);
      if (prepared.attemptCount !== fence.attemptCount || privateResultKey(prepared) !== privateResultKey(descriptor) || prepared.byteLength !== descriptor.byteLength || prepared.expiresAt !== descriptor.expiresAt) throw invalid();
      const receipt = await storage.write(descriptor, bytes, { signal }); check(signal);
      assertPrivateStorageIdentity(receipt.storageIdentity, descriptor.storageIdentity);
      if (receipt.objectKey !== privateResultKey(descriptor) || privateResultKey(receipt) !== receipt.objectKey || receipt.byteLength !== descriptor.byteLength || receipt.expiresAt !== descriptor.expiresAt) throw invalid();
      return repository.complete(fence);
    },
    async resume(userId: string, generationId: string, workerId: string, leaseSeconds: number, signal: AbortSignal) {
      check(signal); const fence = privatePublicationFence(await repository.acquire(userId, generationId, workerId, leaseSeconds)); check(signal);
      if (fence.userId !== userId || fence.generationId !== generationId || fence.workerId !== workerId) throw invalid();
      const value = await repository.find(fence); check(signal);
      if (value.userId !== fence.userId || value.generationId !== fence.generationId || value.attemptCount !== fence.attemptCount) throw invalid();
      assertPrivateStorageIdentity(value.storageIdentity, storage.storageIdentity);
      const bytes = await storage.read(privateResultKey(value), { signal, maxBytes: AI_PRIVATE_RESULT_MAX_BYTES, storageIdentity: value.storageIdentity }); check(signal);
      if (!isUint8Array(bytes) || bytes.byteLength !== value.byteLength || digest(bytes) !== value.sha256) throw invalid();
      return repository.complete(fence);
    },
  };
}
