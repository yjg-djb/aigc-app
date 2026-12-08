import type { QueryExecutor } from "../../core/database.ts";
import type { AfterSaleRefundBlockReason, AfterSaleRefundEligibility } from "../../context/after-sale-refund-eligibility.ts";

interface EligibilityRow {
  fulfillment_id: string; order_id: string; currency: string; status: string; payment_status: string;
  subtotal: string; source_count: number; consistent: boolean; available_amount: string;
  refunded_amount: string; pending_refund_amount: string; active_request_id: string | null; as_of: Date;
}

/** One statement gives reads a coherent snapshot. Call again after the creation lock, not with client amounts. */
export async function readAfterSaleRefundEligibility(tx: QueryExecutor, actorId: string, fulfillmentId: string, restricted = false): Promise<AfterSaleRefundEligibility | null> {
  const row = (await tx.query<EligibilityRow>(restricted ? "select * from ido_after_sale.buyer_balance($1::uuid)" : `with scope as (
      select f.id fulfillment_id,f.order_id,f.status,f.subtotal,o.currency,o.payment_status
      from order_fulfillments f join orders o on o.id=f.order_id where f.id=$1::uuid and o.user_id=$2::uuid
    ), sources as (
      select p.id,case when p.status='refunded' then 0 else p.amount end amount,p.currency
      from payments p join scope s on s.order_id=p.order_id
      where p.status in('succeeded','partially_refunded','refunded') and p.provider_payment_id is not null
      order by p.created_at,p.id limit 2
    ) select s.*,statement_timestamp() as_of,source.count source_count,
      source.consistent and fr.consistent and pr.consistent consistent,
      greatest(0,least(s.subtotal-fr.refunded-fr.pending,source.amount-pr.reserved))::text available_amount,
      fr.refunded::text refunded_amount,fr.pending::text pending_refund_amount,active.id active_request_id
    from scope s
    cross join lateral (select count(*)::int count,coalesce(max(p.amount),0) amount,
      coalesce(bool_and(p.currency=s.currency),true) consistent from sources p) source
    cross join lateral (select
      coalesce(sum(r.amount) filter(where r.status='succeeded'),0) refunded,
      coalesce(sum(r.amount) filter(where r.status in('pending','processing')),0) pending,
      coalesce(bool_and(r.order_id=s.order_id and a.order_id=s.order_id and r.currency=s.currency),true) consistent
      from payment_refunds r join after_sale_requests a on a.id=r.after_sale_id
      where a.fulfillment_id=s.fulfillment_id and r.status in('pending','processing','succeeded')) fr
    cross join lateral (select coalesce(sum(r.amount),0) reserved,
      coalesce(bool_and(r.order_id=s.order_id and r.currency=s.currency),true) consistent
      from payment_refunds r where r.payment_id in(select id from sources) and r.status in('pending','processing','succeeded')) pr
    left join lateral (select a.id from after_sale_requests a where a.fulfillment_id=s.fulfillment_id
      and a.status not in('refund_confirmed','resolved','rejected','withdrawn') order by a.created_at,a.id limit 1) active on true`,
  restricted ? [fulfillmentId] : [fulfillmentId, actorId])).rows[0];
  if (!row) return null;
  const consistent = row.consistent && [row.subtotal, row.available_amount, row.refunded_amount, row.pending_refund_amount].every(value => {
    const amount = Number(value), minor = Math.round(amount * 100);
    return Number.isFinite(amount) && amount >= 0 && Number.isSafeInteger(minor) && minor / 100 === amount;
  });
  const paymentReason: AfterSaleRefundBlockReason | null = row.source_count === 0 ? "PAYMENT_SOURCE_NOT_FOUND"
    : row.source_count > 1 ? "REFUND_PAYMENT_AMBIGUOUS" : !consistent ? "REFUND_FULFILLMENT_BINDING_CONFLICT" : null;
  const available = paymentReason ? null : Number(row.available_amount);
  const reason: AfterSaleRefundBlockReason | null = !["paid", "processing", "shipped", "completed"].includes(row.status)
    || !["paid", "refunding"].includes(row.payment_status) ? "AFTER_SALE_INELIGIBLE"
    : row.active_request_id ? "AFTER_SALE_ALREADY_ACTIVE" : paymentReason
    ?? (available === 0 ? "AFTER_SALE_NO_REFUNDABLE_AMOUNT" : null);
  return { fulfillment_id: row.fulfillment_id, order_id: row.order_id, currency: row.currency,
    eligible: reason === null, reason, available_amount: available, refunded_amount: consistent ? Number(row.refunded_amount) : null,
    pending_refund_amount: consistent ? Number(row.pending_refund_amount) : null, active_request_id: row.active_request_id, as_of: row.as_of.toISOString() };
}
