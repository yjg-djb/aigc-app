import { privateResultError, privateResultId } from "./ai-private-result.ts";
import { requireAgentScope } from "./creative-agent-submission.ts";

export interface PrivateRecoverySnapshot {
  readonly generationId: string; readonly userId: string; readonly generationStatus: string;
  readonly generationUpdatedAt: string; readonly submissionState: string; readonly observationStatus: string | null; readonly observationVersion: number | null;
  readonly generationAttempt: number; readonly recoveryAttempt: number | null; readonly recoveryState: string | null;
  readonly reason: string; readonly hasTask: boolean; readonly hasPublication: boolean; readonly hasReviewReceipt: boolean;
  readonly nextAttemptAt: string | null; readonly leaseUntil: string | null;
  readonly expiresAt: string | null;
  readonly cleanupState: string | null; readonly absenceObservedAt: string | null;
  readonly reviewCount: number; readonly objectPresence: "not_checked";
}
export interface PrivateRecoveryOperation { readonly snapshot: PrivateRecoverySnapshot; readonly revision: string; }
/** Candidate-database diagnostic, independent of the Agent recovery scope. No object locator is exposed. */
export interface PrivateOwnershipBlock {
  readonly generationId: string;
  readonly state: "needs_review";
  readonly reason: "original_identity_missing" | "cleanup_identity_mismatch";
  readonly agentScope: "recorded" | "missing";
}
export interface PrivateOwnershipBlockPage { readonly items: readonly PrivateOwnershipBlock[]; readonly nextCursor: string | null; }
export interface PrivateRecoveryReview {
  readonly reviewId: string; readonly generationId: string; readonly actorId: string;
  readonly note: string; readonly revision: string; readonly createdAt: string;
}
export interface PrivateOperationsRepository {
  ownershipBlocks(actor: string, limit: number, after: string | null): Promise<PrivateOwnershipBlockPage>;
  list(actor: string, scope: string, limit: number, after: string | null): Promise<{ readonly items: readonly PrivateRecoveryOperation[]; readonly nextCursor: string | null }>;
  read(actor: string, scope: string, id: string): Promise<PrivateRecoveryOperation & { readonly reviews: readonly PrivateRecoveryReview[] }>;
  review(actor: string, scope: string, id: string, key: string, revision: string, note: string): Promise<{ readonly replayed: boolean; readonly review: PrivateRecoveryReview }>;
}
export function capturePrivateReview(id: string, key: string, revision: string, note: string) {
  if (typeof note !== "string" || note.trim().length < 8 || note.length > 500 || [...note].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw privateResultError("AI_PRIVATE_REVIEW_NOTE_INVALID", 400);
  return Object.freeze({ id: privateResultId(id), key: privateResultId(key), revision: requireAgentScope(revision), note: note.trim() });
}
