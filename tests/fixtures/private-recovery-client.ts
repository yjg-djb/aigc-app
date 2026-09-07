import type { RecoveryDetail } from "../../src/app/features/admin/privateRecoveryApi";
export const recoveryTestId = "12345678-1234-4234-8234-123456789abc";
export function recoveryDetail(generationId = recoveryTestId): RecoveryDetail {
  return { revision: "a".repeat(64), reviews: [], snapshot: { generationId, userId: recoveryTestId, generationStatus: "processing", generationAttempt: 1,
    generationUpdatedAt: "2026-09-07T00:00:00.000Z", submissionState: "bound", observationStatus: "processing", observationVersion: 1,
    recoveryAttempt: 2, recoveryState: "retry_wait", reason: "retry_wait", hasTask: true, hasPublication: false, hasReviewReceipt: false,
    nextAttemptAt: "2026-09-07T01:00:00.000Z", leaseUntil: null, expiresAt: null, cleanupState: null, absenceObservedAt: null, reviewCount: 0, objectPresence: "not_checked" } };
}
