import { afterSaleFingerprint, normalizeAfterSaleAction, type AfterSaleActionReceipt, type AfterSaleRole } from "../../context/after-sales.ts";
import type { QueryExecutor } from "../../core/database.ts";

/** Called only after checking current request/store access, including inactive stores. */
export async function readAfterSaleActionReceipt(tx: QueryExecutor, actorId: string, role: Exclude<AfterSaleRole, "consumer">, requestId: string, key: string): Promise<AfterSaleActionReceipt | null> {
  const rows = (await tx.query<{
    idempotency_key: string; request_id: string; request_fingerprint: string;
    kind: AfterSaleActionReceipt["kind"]; created_at: Date;
  }>(`select r.idempotency_key::text, r.response_id::text as request_id, r.request_fingerprint,
      case when e.action in ('prepare_refund','retry_refund') then 'refund_command' else 'transition' end as kind,
      greatest(r.created_at,e.created_at,c.created_at) as created_at
    from after_sale_idempotency r
    join after_sale_events e on e.request_id=r.response_id and e.actor_id=r.actor_id and e.actor_role=$2
      and e.source_event_key=any(array[$5,'after-sale:action:'||r.actor_id::text||':'||r.idempotency_key::text])
    left join payment_refund_commands c on c.actor_id=r.actor_id and c.idempotency_key=r.idempotency_key
      and c.after_sale_id=r.response_id and c.request_fingerprint=r.request_fingerprint and c.action=e.action
    where r.actor_id=$1::uuid and r.response_id=$3::uuid and r.idempotency_key=$4::uuid
      and lower(r.scope)='action:'||r.response_id::text
      and (e.action not in ('prepare_refund','retry_refund') or ($2='platform' and c.id is not null))
    limit 2`, [actorId, role, requestId, key, `after-sale:action:${actorId}:${key}`])).rows;
  if (rows.length !== 1) return rows.length === 0 && role === "platform" ? (await readAlipayAfterSaleActionReceipt(tx, actorId, requestId, key))?.receipt ?? null : null;
  const row = rows[0]!;
  return { idempotency_key: row.idempotency_key, request_id: row.request_id, request_fingerprint: row.request_fingerprint,
    kind: row.kind, created_at: row.created_at.toISOString() };
}

/** Alipay owns its journal, never a Stripe worker command. All three immutable records must agree. */
export async function readAlipayAfterSaleActionReceipt(tx: QueryExecutor, actorId: string, requestId: string, key: string, isolated = false): Promise<{ readonly refundId: string; readonly policyFingerprint: string; readonly receipt: AfterSaleActionReceipt } | null> {
  const querySql = isolated
    ? `select f.id::text as refund_id,r.request_fingerprint,
        greatest(r.created_at,ido_alipay_runtime.verify_alipay_action_event(r.response_id,r.actor_id,r.idempotency_key,a.metadata->'input'->>'note',a.metadata->'input'->'evidence'),a.received_at) as created_at,
        a.metadata->'input' as input,p.metadata as prepared,p.payload_hash as prepared_fingerprint
      from after_sale_idempotency r
      join payment_refund_events a on a.after_sale_id=r.response_id and a.actor_id=r.actor_id and a.idempotency_key=r.idempotency_key
        and a.request_fingerprint=r.request_fingerprint and a.payload_hash=r.request_fingerprint
        and a.provider='alipay' and a.event_type='alipay_after_sale_action_authorized'
        and a.source_event_key='alipay-after-sale-action:'||r.actor_id::text||':'||r.idempotency_key::text
      join payment_refunds f on f.id=a.refund_id and f.after_sale_id=r.response_id and f.requested_by=r.actor_id and f.provider='alipay'
      join payment_refund_events p on p.refund_id=f.id and p.after_sale_id=f.after_sale_id and p.provider='alipay'
        and p.event_type='alipay_candidate_prepared' and p.source_event_key='alipay-refund-v1:'||f.id::text||':prepared'
        and p.payload_hash=a.metadata->>'preparedFingerprint' and p.metadata->>'fingerprint'=p.payload_hash
        and p.metadata->>'refundId'=f.id::text and p.metadata->'request'->>'localRefundId'=f.id::text
        and p.metadata->'request'->>'localPaymentId'=f.payment_id::text and p.metadata->'request'->>'orderId'=f.order_id::text
      where r.actor_id=$1::uuid and r.response_id=$2::uuid and r.idempotency_key=$3::uuid
        and r.scope='action:'||r.response_id::text
        and ido_alipay_runtime.verify_alipay_action_event(r.response_id,r.actor_id,r.idempotency_key,a.metadata->'input'->>'note',a.metadata->'input'->'evidence') is not null
      limit 2`
    : `select f.id::text as refund_id,r.request_fingerprint,greatest(r.created_at,e.created_at,a.received_at) as created_at,
        a.metadata->'input' as input,p.metadata as prepared,p.payload_hash as prepared_fingerprint
      from after_sale_idempotency r
      join after_sale_events e on e.request_id=r.response_id and e.actor_id=r.actor_id and e.actor_role='platform'
        and e.action='prepare_refund' and e.source_event_key='after-sale:action:'||r.actor_id::text||':'||r.idempotency_key::text
      join payment_refund_events a on a.after_sale_id=r.response_id and a.actor_id=r.actor_id and a.idempotency_key=r.idempotency_key
        and a.request_fingerprint=r.request_fingerprint and a.payload_hash=r.request_fingerprint
        and a.provider='alipay' and a.event_type='alipay_after_sale_action_authorized'
        and a.source_event_key='alipay-after-sale-action:'||r.actor_id::text||':'||r.idempotency_key::text
        and a.metadata->'input'->>'note'=e.note and a.metadata->'input'->'evidence'=e.evidence
      join payment_refunds f on f.id=a.refund_id and f.after_sale_id=r.response_id and f.requested_by=r.actor_id and f.provider='alipay'
      join payment_refund_events p on p.refund_id=f.id and p.after_sale_id=f.after_sale_id and p.provider='alipay'
        and p.event_type='alipay_candidate_prepared' and p.source_event_key='alipay-refund-v1:'||f.id::text||':prepared'
        and p.payload_hash=a.metadata->>'preparedFingerprint' and p.metadata->>'fingerprint'=p.payload_hash
        and p.metadata->>'refundId'=f.id::text and p.metadata->'request'->>'localRefundId'=f.id::text
        and p.metadata->'request'->>'localPaymentId'=f.payment_id::text and p.metadata->'request'->>'orderId'=f.order_id::text
      where r.actor_id=$1::uuid and r.response_id=$2::uuid and r.idempotency_key=$3::uuid
        and r.scope='action:'||r.response_id::text limit 2`;
  const rows = (await tx.query<{
    refund_id: string; request_fingerprint: string; created_at: Date;
    input: unknown; prepared: Record<string, unknown>; prepared_fingerprint: string;
  }>(querySql, [actorId, requestId, key])).rows;
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  try {
    const input = normalizeAfterSaleAction(row.input, key);
    if (input.action !== "prepare_refund" || input.approvedAmount !== null
      || afterSaleFingerprint({ id: requestId, requested: "platform", ...input }) !== row.request_fingerprint) return null;
    const { fingerprint, ...prepared } = row.prepared;
    if (fingerprint !== row.prepared_fingerprint || afterSaleFingerprint(prepared) !== fingerprint) return null;
    return { refundId: row.refund_id, policyFingerprint: afterSaleFingerprint(prepared.policy), receipt: { idempotency_key: key, request_id: requestId,
      request_fingerprint: row.request_fingerprint, kind: "refund_command", created_at: row.created_at.toISOString() } };
  } catch { return null; }
}
