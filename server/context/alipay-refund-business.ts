import type { AlipayRefundCheckpoint, AlipayRefundPolicy } from "./alipay-refund-command.ts";

export interface AlipayRefundAuthorization {
  readonly refundId: string;
  readonly afterSaleId: string;
  readonly replayed: boolean;
}
export interface AlipayRefundProjection {
  readonly refundId: string;
  readonly status: "waiting" | "reconciliation_required" | "succeeded";
  readonly replayed: boolean;
  readonly inventoryDecision: string | null;
}
/** Internal candidate only. No caller-supplied money or provider observations. */
export interface AlipayRefundBusinessRepository {
  authorize(actorId: string, afterSaleId: string, idempotencyKey: string, policy: AlipayRefundPolicy): Promise<AlipayRefundAuthorization>;
  applyLatest(refundId: string): Promise<AlipayRefundProjection>;
}
export interface AlipayRefundRunner {
  run(refundId: string, signal?: AbortSignal): Promise<AlipayRefundCheckpoint>;
}
