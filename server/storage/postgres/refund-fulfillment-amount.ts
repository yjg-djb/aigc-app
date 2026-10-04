import { afterSaleError } from "../../context/after-sales.ts";
import type { QueryExecutor } from "../../core/database.ts";
import { assertRefundOrderItemAmount } from "./refund-order-item-amount.ts";

interface RefundFulfillment {
  readonly id: string;
  readonly status: string;
  readonly subtotal: string;
  readonly shipped_at: Date | null;
  readonly currency: string;
}

/** Additional to the payment-wide cap: one store cannot consume another fulfillment's money.
 * Called only when authorizing a new refund or retrying a provider-confirmed failure.
 * Never use this to reject projection of money the provider has already refunded.
 */
export async function assertRefundFulfillmentAmount(tx: QueryExecutor, sale: Readonly<Record<string, unknown>>, amount: number): Promise<RefundFulfillment> {
  const minor = Math.round(amount * 100);
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isSafeInteger(minor) || minor / 100 !== amount) {
    throw afterSaleError("权威退款金额必须为精确到分的正数", 409, "REFUND_AMOUNT_INVALID");
  }
  const fulfillment = (await tx.query<RefundFulfillment>(`select f.id,f.status,f.subtotal,f.shipped_at,o.currency
    from order_fulfillments f join orders o on o.id=f.order_id
    where f.id=$1::uuid and f.order_id=$2::uuid for update of f`, [sale.fulfillment_id, sale.order_id])).rows[0];
  if (!fulfillment) throw afterSaleError("退款关联履约单不存在", 409, "REFUND_FULFILLMENT_NOT_FOUND");
  if (!Number.isFinite(Number(fulfillment.subtotal)) || Number(fulfillment.subtotal) < 0) {
    throw afterSaleError("履约金额异常，请先核对权威订单", 409, "REFUND_FULFILLMENT_AMOUNT_INVALID");
  }
  // Separate statement after taking the lock: see reservations committed by a previous lock owner.
  // All providers and item-level refunds count; only a confirmed failed attempt releases its amount.
  const budget = (await tx.query<{ available: boolean; consistent: boolean }>(`select
      coalesce(sum(r.amount),0)+$3::numeric <= $4::numeric as available,
      coalesce(bool_and(a.order_id=$2::uuid and r.order_id=$2::uuid and r.currency=$5),true) as consistent
    from payment_refunds r join after_sale_requests a on a.id=r.after_sale_id
    where a.fulfillment_id=$1::uuid
      and r.status in('pending','processing','succeeded')`,
  [sale.fulfillment_id, sale.order_id, amount, fulfillment.subtotal, fulfillment.currency])).rows[0];
  if (!budget?.consistent) throw afterSaleError("履约退款记录的订单或币种不一致，请先核对", 409, "REFUND_FULFILLMENT_BINDING_CONFLICT");
  if (!budget.available) throw afterSaleError("退款金额超过该履约单的剩余可退金额，请核对已退和退款中记录", 409, "REFUND_AMOUNT_EXCEEDS_FULFILLMENT_AVAILABLE");
  await assertRefundOrderItemAmount(tx, sale, amount);
  return fulfillment;
}
