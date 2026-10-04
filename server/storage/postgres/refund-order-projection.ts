import { afterSaleError } from "../../context/after-sales.ts";
import { rollupOrderFulfillments, type OrderStatus } from "../../context/commerce.ts";
import type { QueryExecutor } from "../../core/database.ts";

type Row = Record<string, unknown>;
const conflict = () => afterSaleError("退款与原订单收款记录不一致，订单汇总未确认", 409, "REFUND_ORDER_PROJECTION_CONFLICT");

/** Lock before any refund/fulfillment mutation. NO KEY UPDATE also permits append-only evidence FK checks. */
export async function lockRefundOrderProjection(tx: QueryExecutor, refundId: string, pointer: Row) {
  const sale = (await tx.query<Row>("select * from after_sale_requests where id=$1::uuid for no key update", [pointer.after_sale_id])).rows[0];
  const payment = (await tx.query<Row>("select * from payments where id=$1::uuid for no key update", [pointer.payment_id])).rows[0];
  if (!sale || !payment || sale.order_id !== payment.order_id) throw conflict();
  const order = (await tx.query<Row>("select * from orders where id=$1::uuid for no key update", [sale.order_id])).rows[0];
  const refund = (await tx.query<Row>("select * from payment_refunds where id=$1::uuid for no key update", [refundId])).rows[0];
  if (!order || !refund || refund.after_sale_id !== sale.id || refund.payment_id !== payment.id
    || refund.order_id !== order.id || sale.user_id !== order.user_id || refund.provider !== payment.provider) throw conflict();
  return { sale, payment, order, refund };
}

/** Caller has verified a successful provider/business receipt and holds the lock chain above. */
export async function projectSuccessfulRefundOrder(tx: QueryExecutor, orderId: string, paymentId: string): Promise<void> {
  // A fresh statement after the parent lock sees refunds committed by the previous owner, including sibling stores.
  const row = (await tx.query<{
    id: string; status: OrderStatus; payment_status: string; source_count: number;
    source_id: string | null; source_consistent: boolean; refunds_consistent: boolean;
    refunded_amount_positive: boolean; full_refund: boolean; fulfillments: OrderStatus[];
  }>(`with source as (
      select p.* from payments p where p.order_id=$1::uuid and p.status in('succeeded','partially_refunded','refunded')
    ), refunds as (
      select r.*,a.order_id as sale_order_id,a.status as sale_status from payment_refunds r
      left join after_sale_requests a on a.id=r.after_sale_id where (r.order_id=$1::uuid or r.payment_id=$2::uuid) and r.status='succeeded'
    ) select o.id,o.status,o.payment_status,
      (select count(*)::int from source) source_count,(select min(id::text) from source) source_id,
      o.payment_anomaly is null and o.payment_status in('paid','refunded')
        and o.status in('paid','processing','shipped','completed','refunded')
        and (select coalesce(bool_and(p.id=$2::uuid and p.currency=o.currency and p.amount=o.total
          and p.amount>0 and p.amount_minor=p.amount*100 and p.provider_payment_id is not null),false) from source p) source_consistent,
      (select coalesce(bool_and((r.order_id=o.id and r.payment_id=$2::uuid and r.sale_order_id=o.id and r.sale_status='refund_confirmed'
        and r.currency=o.currency and r.provider=(select provider from payments where id=$2::uuid)) is true),false) from refunds r)
        and (select coalesce(sum(amount),0) from refunds)<=o.total refunds_consistent,
      (select coalesce(sum(amount),0)>0 from refunds) refunded_amount_positive,
      (select coalesce(sum(amount),0)=o.total from refunds) full_refund,
      array(select f.status from order_fulfillments f where f.order_id=o.id order by f.id) fulfillments
    from orders o where o.id=$1::uuid`, [orderId, paymentId])).rows[0];
  if (!row || row.source_count !== 1 || row.source_id !== paymentId || !row.source_consistent
    || !row.refunds_consistent || !row.refunded_amount_positive || row.fulfillments.length === 0) throw conflict();
  const status = row.full_refund ? "refunded" : rollupOrderFulfillments(row.fulfillments, row.status);
  const paymentStatus = row.full_refund ? "refunded" : "paid";
  // Existing refunded/cancelled business state is never reopened by a partial/stale snapshot.
  if (!row.full_refund && row.payment_status === "refunded") throw conflict();
  const updated = await tx.query(`update orders set status=$2,payment_status=$3,
      refunded_at=case when $3='refunded' then coalesce(refunded_at,now()) else refunded_at end,
      processing_at=case when $2='processing' then coalesce(processing_at,now()) else processing_at end,
      shipped_at=case when $2='shipped' then coalesce(shipped_at,now()) else shipped_at end,
      completed_at=case when $2='completed' then coalesce(completed_at,now()) else completed_at end,
      version=version+1,updated_at=now()
    where id=$1::uuid and (status is distinct from $2 or payment_status is distinct from $3 or ($3='refunded' and refunded_at is null)
      or ($2='processing' and processing_at is null) or ($2='shipped' and shipped_at is null) or ($2='completed' and completed_at is null)) returning id`,
  [orderId, status, paymentStatus]);
  if (updated.rowCount > 1) throw conflict();
}
