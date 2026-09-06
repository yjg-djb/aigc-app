export type WechatpayRefundWorkStatus = "scheduled" | "leased" | "retry_wait" | "needs_review" | "completed";
export interface WechatpayRefundLease {
  readonly refundId: string;
  readonly merchantId: string;
  readonly token: string;
  readonly revision: number;
  readonly attempt: number;
}
export interface WechatpayRefundOperation {
  readonly refundId: string;
  readonly afterSaleId: string;
  readonly orderId: string;
  readonly amountMinor: number;
  readonly currency: "CNY";
  readonly refundStatus: string;
  readonly workStatus: WechatpayRefundWorkStatus;
  readonly attempt: number;
  readonly nextAttemptAt: string | null;
  readonly errorCode: string | null;
  readonly dispatched: boolean;
}
export interface WechatpayRefundWorkOutcome {
  readonly status: "retry_wait" | "needs_review" | "completed";
  readonly errorCode: string | null;
}
export interface WechatpayRefundOperationsRepository {
  list(actorId: string, merchantId: string, limit: number): Promise<readonly WechatpayRefundOperation[]>;
  read(actorId: string, merchantId: string, refundId: string): Promise<WechatpayRefundOperation>;
  recheck(actorId: string, merchantId: string, refundId: string, key: string, note: string): Promise<{ readonly replayed: boolean }>;
  claim(merchantId: string, workerId: string, leaseSeconds: number): Promise<WechatpayRefundLease | null>;
  finish(lease: WechatpayRefundLease, outcome: WechatpayRefundWorkOutcome): Promise<void>;
}
