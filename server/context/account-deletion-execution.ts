/** Account deletion executor contract shared by the worker (orchestration) and the PostgreSQL executor (storage). */
export const ACCOUNT_DELETION_EXECUTION = Object.freeze({ intervalMs: 5 * 60_000, lock: "account-deletion-executor-v1", anonymousName: "已注销用户" });
export type DeletionBlocker = "non_consumer_account" | "privileged_role" | "store_owner" | "open_order" | "open_after_sale" | "open_refund";
export type DeletionClaim =
  | { kind: "none" }
  | { kind: "busy" }
  | { kind: "deferred"; requestId: string; reason: "display_tasks_pending" }
  | { kind: "blocked"; requestId: string; userId: string; blockers: readonly DeletionBlocker[] }
  | { kind: "execute"; requestId: string; userId: string; identityIssuer: string | null; identitySubject: string | null };
export type ErasureCounts = Readonly<Record<string, number>>;
