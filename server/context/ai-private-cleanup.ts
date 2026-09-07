import { privateResultId, privateResultError } from "./ai-private-result.ts";
import { requireAiWorkerId } from "./ai-generation.ts";

export interface PrivateCleanupClaim {
  readonly generationId: string; readonly userId: string; readonly objectKey: string;
  readonly token: string; readonly workerId: string;
}
export interface PrivateCleanupRepository {
  claimNext(workerId: string, leaseSeconds: number): Promise<PrivateCleanupClaim | null>;
  assertClaim(claim: PrivateCleanupClaim): Promise<void>;
  finish(claim: PrivateCleanupClaim, outcome: "absence_observed" | "retry"): Promise<void>;
}
export interface PrivateObjectCleaner {
  remove(objectKey: string, signal: AbortSignal): Promise<{ readonly objectKey: string; readonly outcome: "absence_observed" }>;
}
export function capturePrivateCleanupClaim(value: PrivateCleanupClaim): PrivateCleanupClaim {
  const userId = privateResultId(value.userId), generationId = privateResultId(value.generationId);
  if (!new RegExp(`^ai-private-results/${userId}/${generationId}/[a-f0-9]{64}\\.(png|jpg|webp)$`, "u").test(value.objectKey)) throw privateResultError("AI_PRIVATE_CLEANUP_CLAIM_INVALID", 409);
  return Object.freeze({ userId, generationId, objectKey: value.objectKey, token: privateResultId(value.token), workerId: requireAiWorkerId(value.workerId) });
}
