import type { AlipayRefundCheckpoint, AlipayRefundPolicy } from "./alipay-refund-command.ts";
import type { AfterSaleActionInput } from "./after-sales.ts";

export interface AlipayRefundAuthorization {
  readonly refundId: string;
  readonly afterSaleId: string;
  readonly actionItem?: Readonly<Record<string,unknown>>;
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
  /** Read-only channel selection; authorization must revalidate under the original intent lock. */
  handlesAction?(actorId: string, afterSaleId: string, input: AfterSaleActionInput): Promise<boolean>;
  authorizeAction?(actorId: string, afterSaleId: string, input: AfterSaleActionInput, policy: AlipayRefundPolicy): Promise<AlipayRefundAuthorization>;
  /** Rule 1: automatically prepares one unsettled <= limit merchant-direct-approved Alipay refund without manual platform intervention. */
  authorizeNextDirectMerchantRefund?(policy: AlipayRefundPolicy, maxYuan: number): Promise<AlipayRefundAuthorization | null>;
  applyLatest(refundId: string): Promise<AlipayRefundProjection>;
}
export interface AlipayRefundRunner {
  run(refundId: string, signal?: AbortSignal): Promise<AlipayRefundCheckpoint>;
}
