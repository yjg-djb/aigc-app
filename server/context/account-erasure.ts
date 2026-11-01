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
  fail(claim: AccountErasureClaim, code: string): Promise<void>;
}
export interface AccountDataEraser {
  /** Must check complete schema coverage, legal holds, external copies and in-flight writers BEFORE mutation. */
  preflight(claim: AccountErasureClaim, signal: AbortSignal): Promise<void>;
  /** Includes private photos, public UGC and copies; result means confirmed absence, not queued work. */
  erasePrivateData(claim: AccountErasureClaim, signal: AbortSignal): Promise<void>;
  /** Deletes personal DB records and isolates minimum legally retained records. No provider calls in a DB transaction. */
  eraseDatabase(claim: AccountErasureClaim, signal: AbortSignal): Promise<void>;
}
export class AccountErasureError extends Error {
  constructor(readonly code: string) { super(code); this.name = "AccountErasureError"; }
}
