import type { AfterSaleActionReceipt, AfterSaleRole } from "../../context/after-sales.ts";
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
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  return { idempotency_key: row.idempotency_key, request_id: row.request_id, request_fingerprint: row.request_fingerprint,
    kind: row.kind, created_at: row.created_at.toISOString() };
}
