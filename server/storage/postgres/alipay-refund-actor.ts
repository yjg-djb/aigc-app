import type { QueryExecutor } from "../../core/database.ts";
import { resolvePaymentDirectRefundLimitFen } from "../../context/after-sales.ts";

export async function lockRefundActor(tx: QueryExecutor, actorId: string, isolated: boolean, manage = true): Promise<boolean> {
  if (isolated) {
    const result = await tx.query<{ allowed: boolean }>(
      "select ido_alipay_runtime.lock_active_finance_actor($1::uuid,$2) allowed", [actorId, manage]);
    return result.rows[0]?.allowed === true;
  }
  const result = await tx.query(`select p.id from profiles p join account_roles r on r.user_id=p.id
    where p.id=$1::uuid and p.account_status='active' and r.role='admin' and r.active=true for share of p,r`, [actorId]);
  return result.rows.length === 1;
}

export interface AlipayRefundAuthorityTarget {
  readonly refundId: string;
  readonly afterSaleId: string;
  readonly fulfillmentId: string;
  readonly requestType: string;
  readonly refundMinor: number;
  readonly requestedBy: string | null;
}

/**
 * Authorizes refund command preparation and permanent dispatch claim:
 * 1. Platform finance-admin refunds always require an active finance actor via lockRefundActor.
 * 2. Rule-1 direct merchant / pre-production auto-approved refunds require:
 *    - refundable request_type, amount > 0 and <= configured direct-refund limit,
 *    - fulfillment still unsettled at both prepare and claim time,
 *    - authoritative system `auto_prepare_refund` event bound to this exact refundId, AND
 *    - matching direct `approved_pending_refund` transition by the merchant actor (or system auto_approve).
 */
export async function lockRefundApprovalAuthority(
  tx: QueryExecutor,
  target: AlipayRefundAuthorityTarget,
  isolated: boolean,
): Promise<boolean> {
  if (target.requestedBy && await lockRefundActor(tx, target.requestedBy, isolated)) {
    return true;
  }
  if (!["cancel_refund", "refund_only", "return_refund"].includes(target.requestType)) {
    return false;
  }
  const maxMinor = resolvePaymentDirectRefundLimitFen();
  if (maxMinor <= 0 || !Number.isSafeInteger(target.refundMinor) || target.refundMinor <= 0 || target.refundMinor > maxMinor) {
    return false;
  }
  const unsettledClause = isolated
    ? "not ido_alipay_runtime.fulfillment_has_sale_entry($3::uuid)"
    : "not exists(select 1 from store_settlement_entries se where se.source_event_key='sale:'||$3::text)";
  const result = await tx.query<{ allowed: boolean }>(`
    select (
      exists (
        select 1 from after_sale_events e
        where e.request_id = $1::uuid
          and e.actor_role = 'system'
          and e.action = 'auto_prepare_refund'
          and e.source_event_key = 'alipay-direct-refund-authorized:' || $2::text
      )
      and exists (
        select 1 from after_sale_events ev
        where ev.request_id = $1::uuid
          and ev.to_status = 'approved_pending_refund'
          and (
            ($4::uuid is not null and ev.actor_role = 'merchant' and ev.action in ('accept', 'approve_inspection') and ev.actor_id = $4::uuid)
            or ($4::uuid is null and ev.actor_role = 'system' and ev.action = 'auto_approve' and ev.actor_id is null)
          )
      )
      and ${unsettledClause}
    ) as allowed
  `, [target.afterSaleId, target.refundId, target.fulfillmentId, target.requestedBy]);
  return result.rows[0]?.allowed === true;
}
