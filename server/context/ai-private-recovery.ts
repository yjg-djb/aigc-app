import { privatePublicationFence } from "./ai-private-publication.ts";
import { privateResultError, privateResultId } from "./ai-private-result.ts";
import { requireAgentScope } from "./creative-agent-submission.ts";
import type { GenerationAttemptFence } from "./ai-generation.ts";

export interface PrivateRecoveryClaim extends GenerationAttemptFence {
  readonly scopeHash: string; readonly token: string; readonly attempt: number;
  readonly hasPublication: boolean; readonly hasReceipt: boolean;
}
export type PrivateRecoveryOutcome = "completed" | "retry_wait" | "needs_review";
export interface PrivateRecoveryRepository {
  claimNext(scope: string, worker: string, seconds: number): Promise<PrivateRecoveryClaim | null>;
  assertClaim(claim: PrivateRecoveryClaim): Promise<void>;
  finish(claim: PrivateRecoveryClaim, outcome: PrivateRecoveryOutcome): Promise<void>;
}
export function capturePrivateRecoveryClaim(value: PrivateRecoveryClaim): PrivateRecoveryClaim {
  if (!Number.isSafeInteger(value.attempt) || value.attempt < 1 || typeof value.hasPublication !== "boolean" || typeof value.hasReceipt !== "boolean") throw privateResultError("AI_PRIVATE_RECOVERY_CLAIM_INVALID", 409);
  return Object.freeze({ ...privatePublicationFence(value), scopeHash: requireAgentScope(value.scopeHash), token: privateResultId(value.token),
    attempt: value.attempt, hasPublication: value.hasPublication, hasReceipt: value.hasReceipt });
}
