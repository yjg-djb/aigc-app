export type AlipayRefundWorkStatus = "scheduled" | "leased" | "retry_wait" | "needs_review" | "completed";
export interface AlipayRefundLease {
  readonly refundId: string;
  readonly merchantKey: string;
  readonly token: string;
  readonly revision: number;
  readonly attempt: number;
}
export interface AlipayRefundOperation {
  readonly refundId: string;
  readonly afterSaleId: string;
  readonly orderId: string;
  readonly amountMinor: number;
  readonly currency: "CNY";
  readonly refundStatus: string;
  readonly workStatus: AlipayRefundWorkStatus;
  readonly attempt: number;
  readonly nextAttemptAt: string | null;
  readonly errorCode: string | null;
  readonly dispatched: boolean;
}
export interface AlipayRefundWorkOutcome {
  readonly status: "retry_wait" | "needs_review" | "completed";
  readonly errorCode: string | null;
}
export interface AlipayRefundOperationsRepository {
  list(actorId: string, merchantKey: string, limit: number): Promise<readonly AlipayRefundOperation[]>;
  read(actorId: string, merchantKey: string, refundId: string): Promise<AlipayRefundOperation>;
  recheck(actorId: string, merchantKey: string, refundId: string, key: string, note: string): Promise<{ readonly replayed: boolean }>;
  claim(merchantKey: string, workerId: string, leaseSeconds: number): Promise<AlipayRefundLease | null>;
  finish(lease: AlipayRefundLease, outcome: AlipayRefundWorkOutcome): Promise<void>;
}
