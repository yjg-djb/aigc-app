import type { WechatpayRefundCheckpoint, WechatpayRefundPolicy } from "./wechatpay-refund-command.ts";

export interface WechatpayRefundAuthorization {
  readonly refundId: string;
  readonly afterSaleId: string;
  readonly replayed: boolean;
}
export interface WechatpayRefundProjection {
  readonly refundId: string;
  readonly status: "waiting" | "reconciliation_required" | "succeeded";
  readonly replayed: boolean;
  readonly inventoryDecision: string | null;
}
/** Internal candidate only. No caller-supplied money or provider observations. */
export interface WechatpayRefundBusinessRepository {
  authorize(actorId: string, afterSaleId: string, idempotencyKey: string, policy: WechatpayRefundPolicy): Promise<WechatpayRefundAuthorization>;
  applyLatest(refundId: string): Promise<WechatpayRefundProjection>;
}
export interface WechatpayRefundRunner {
  run(refundId: string, signal?: AbortSignal): Promise<WechatpayRefundCheckpoint>;
}
