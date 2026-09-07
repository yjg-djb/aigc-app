import type { GenerationAttemptFence, GenerationJob } from "./ai-generation.ts";
import { requireAiWorkerId } from "./ai-generation.ts";
import { privateResultError, privateResultId, type PrivateResultDescriptor } from "./ai-private-result.ts";

export interface PrivatePublication extends PrivateResultDescriptor {
  readonly attemptCount: number; readonly provider: string; readonly model: string;
}
export interface PrivatePublicationRepository {
  assertAttempt(fence: GenerationAttemptFence): Promise<void>;
  prepare(fence: GenerationAttemptFence, descriptor: PrivateResultDescriptor): Promise<PrivatePublication>;
  find(fence: GenerationAttemptFence): Promise<PrivatePublication>;
  complete(fence: GenerationAttemptFence): Promise<GenerationJob>;
  acquire(userId: string, generationId: string, workerId: string, leaseSeconds: number): Promise<GenerationAttemptFence>;
}
export interface PrivateGeneratedContent {
  readonly bytes: Uint8Array; readonly contentType: PrivateResultDescriptor["contentType"]; readonly expiresAt: string;
}
export function privatePublicationFence(value: GenerationAttemptFence): GenerationAttemptFence {
  if (!Number.isSafeInteger(value.attemptCount) || value.attemptCount < 1) throw privateResultError("AI_PRIVATE_PUBLICATION_FENCE_INVALID", 409);
  return { generationId: privateResultId(value.generationId), userId: privateResultId(value.userId), attemptCount: value.attemptCount, workerId: requireAiWorkerId(value.workerId) };
}
