/** Server-only erasure protocol. No phone number, password or provider response is a receipt. */
export interface AccountErasureIdentity {
  readonly issuer: string;
  readonly subject: string;
}
export interface AccountIdentityEraser {
  erase(identity: AccountErasureIdentity, signal: AbortSignal): Promise<{ readonly outcome: "absence_observed" }>;
}
export const erasureSteps = ["private_data", "identity", "database"] as const;
export type AccountErasureStep = typeof erasureSteps[number];
export interface AccountErasureClaim {
  readonly requestId: string;
  readonly userId: string;
  readonly token: string;
  readonly identity: AccountErasureIdentity;
  readonly nextStep: AccountErasureStep;
}
export interface AccountErasureRepository {
  /** Locks profile and request together, checks due/cancelled/business blockers, then freezes writes. */
  claim(): Promise<AccountErasureClaim | null>;
  assertClaim(claim: AccountErasureClaim): Promise<void>;
  /** Compare-and-swap token and step. Only the final step may complete request + tombstone together. */
  advance(claim: AccountErasureClaim): Promise<void>;
  /** Keep the current phase and release its lease until the next authoritative check time. */
  defer(claim: AccountErasureClaim, nextCheckAt: string): Promise<void>;
  fail(claim: AccountErasureClaim, code: string): Promise<void>;
}
export type AccountErasurePhaseOutcome = { readonly outcome: "complete" } | { readonly outcome: "pending"; readonly nextCheckAt: string };
export interface AccountDataEraser {
  /** Must check complete schema coverage, legal holds, external copies and in-flight writers BEFORE mutation. */
  preflight(claim: AccountErasureClaim, signal: AbortSignal): Promise<void | Extract<AccountErasurePhaseOutcome, { outcome: "pending" }>>;
  /** Includes private photos, public UGC and copies; result means confirmed absence, not queued work. */
  erasePrivateData(claim: AccountErasureClaim, signal: AbortSignal): Promise<AccountErasurePhaseOutcome>;
  /** Deletes personal DB records and isolates minimum legally retained records. No provider calls in a DB transaction. */
  eraseDatabase(claim: AccountErasureClaim, signal: AbortSignal): Promise<AccountErasurePhaseOutcome>;
}
export class AccountErasureError extends Error {
  readonly code: string;
  constructor(code: string) { super(code); this.code = code; this.name = "AccountErasureError"; }
}
