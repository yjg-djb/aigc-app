import { randomUUID } from "node:crypto";
import { afterSaleFingerprint } from "../../context/after-sales.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";
import type { AlipayRefundOperationsRepository, AlipayRefundOperation, AlipayRefundWorkStatus } from "../../context/alipay-refund-operations.ts";

type Row = Record<string, unknown>;
interface State { revision: number; attempt: number; status: AlipayRefundWorkStatus; token: string | null; nextAttemptAt: string | null; errorCode: string | null; }
const fail = (code = "ALIPAY_REFUND_OPERATION_CONFLICT") => Object.assign(new Error("退款核对操作与当前权威状态不一致"), { code, statusCode: 409, expose: true });
const initial = (): State => ({ revision: 0, attempt: 0, status: "scheduled", token: null, nextAttemptAt: null, errorCode: null });
async function admin(tx: QueryExecutor, actorId: string) {
  if (!(await tx.query(`select p.id from profiles p join account_roles r on r.user_id=p.id where p.id=$1::uuid and p.account_status='active'
    and r.role='admin' and r.active=true for share of p,r`, [actorId])).rows.length) throw fail("ALIPAY_REFUND_APPROVAL_UNAVAILABLE");
}
async function clock(tx: QueryExecutor) { return Date.parse(String((await tx.query<{ at: string }>("select to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') as at")).rows[0]!.at)); }
async function state(tx: QueryExecutor, id: string): Promise<State> {
  return (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and event_type='alipay_refund_schedule' order by (metadata->>'revision')::bigint desc limit 1", [id])).rows[0]?.metadata as State | undefined ?? initial();
}
async function write(tx: QueryExecutor, refund: Row, value: State, extra: Row = {}) {
  const metadata = { ...value, ...extra };
  await tx.query(`insert into payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,payload_hash,occurred_at,metadata)
    values($1::uuid,$2::uuid,$3,'alipay_refund_schedule','alipay',$4,clock_timestamp(),$5::jsonb)`,
  [refund.id, refund.after_sale_id, `alipay-refund-schedule:${refund.id}:${value.revision}`, afterSaleFingerprint(metadata), JSON.stringify(metadata)]);
}
const selection = `select r.id,r.after_sale_id,r.order_id,r.payment_id,r.status,p.metadata->'request'->>'refundMinor' as amount_minor,
  s.metadata as schedule,d.occurred_at as dispatched_at,(d.id is not null) as dispatched
  from payment_refunds r join payment_refund_events p on p.refund_id=r.id and p.source_event_key='alipay-refund-v1:'||r.id::text||':prepared'
  left join payment_refund_events d on d.refund_id=r.id and d.source_event_key='alipay-refund-v1:'||r.id::text||':dispatched'
  left join lateral(select metadata from payment_refund_events e where e.refund_id=r.id and e.event_type='alipay_refund_schedule'
    order by (e.metadata->>'revision')::bigint desc limit 1) s on true
  where r.provider='alipay' and (p.metadata->'policy'->>'appId')||':'||(p.metadata->'policy'->>'sellerId')=$1`;
const at = (value: unknown) => value instanceof Date ? value.getTime() : Date.parse(String(value));
const queryFloor = (row: Row) => row.dispatched === true ? at(row.dispatched_at) + 10000 : 0;
// These expressions are internal SQL identifiers/placeholders, never caller-provided text.
const paymentWindow = (payment: string, refundId: string) => `select 1 from payment_refunds peer
  left join lateral(select metadata,occurred_at from payment_refund_events e where e.refund_id=peer.id and e.event_type='alipay_refund_schedule' order by (e.metadata->>'revision')::bigint desc limit 1) schedule on true
  left join payment_refund_events dispatch on dispatch.refund_id=peer.id and dispatch.source_event_key='alipay-refund-v1:'||peer.id::text||':dispatched'
  where peer.payment_id=${payment} and peer.id<>${refundId} and (
    dispatch.occurred_at+interval '3 seconds'>clock_timestamp()
    or (schedule.metadata->>'status'='leased' and (schedule.metadata->>'nextAttemptAt')::timestamptz+interval '3 seconds'>clock_timestamp())
    or (dispatch.id is not null and schedule.occurred_at+interval '3 seconds'>clock_timestamp()))`;
function publicRow(row: Row): AlipayRefundOperation {
  const saved = row.schedule as State | null, current = saved ?? initial();
  return { refundId: String(row.id), afterSaleId: String(row.after_sale_id), orderId: String(row.order_id), amountMinor: Number(row.amount_minor), currency: "CNY",
    refundStatus: String(row.status), workStatus: row.status === "succeeded" ? "completed" : current.status, attempt: current.attempt,
    nextAttemptAt: row.status === "succeeded" || current.status === "needs_review" ? null : current.nextAttemptAt || row.dispatched ? new Date(Math.max(current.nextAttemptAt ? at(current.nextAttemptAt) : 0, queryFloor(row))).toISOString() : null, errorCode: row.status === "succeeded" ? null : current.errorCode, dispatched: row.dispatched === true };
}
async function refund(tx: QueryExecutor, id: string, merchantKey: string) {
  const row = (await tx.query<Row>(`${selection} and r.id=$2::uuid for update of r`, [merchantKey, id])).rows[0];
  if (!row) throw fail("ALIPAY_REFUND_OPERATION_NOT_FOUND");
  return row;
}
export function createPostgresAlipayRefundOperationsRepository(database: Database): AlipayRefundOperationsRepository {
  return {
    list(actorId, merchantKey, limit) { return database.run(async tx => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw fail();
      await admin(tx, actorId);
      return (await tx.query<Row>(`${selection} order by r.created_at desc,r.id desc limit $2`, [merchantKey, limit])).rows.map(publicRow);
    }); },
    read(actorId, merchantKey, id) { return database.run(async tx => {
      await admin(tx, actorId); const row = (await tx.query<Row>(`${selection} and r.id=$2::uuid`, [merchantKey, id])).rows[0];
      if (!row) throw fail("ALIPAY_REFUND_OPERATION_NOT_FOUND"); return publicRow(row);
    }); },
    recheck(actorId, merchantKey, id, key, note) { return database.run(async tx => {
      await admin(tx, actorId);
      await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`after-sale:intent:${actorId}:${key}`]);
      const scope = `alipay-refund-recheck:${id}`, fingerprint = afterSaleFingerprint({ actorId, merchantKey, id, note });
      const prior = (await tx.query<Row>("select * from after_sale_idempotency where actor_id=$1::uuid and idempotency_key=$2::uuid limit 2", [actorId, key])).rows;
      if (prior.length) {
        if (prior.length !== 1 || prior[0]!.scope !== scope || prior[0]!.request_fingerprint !== fingerprint) throw fail("AFTER_SALE_IDEMPOTENCY_CONFLICT");
        return { replayed: true };
      }
      const row = await refund(tx, id, merchantKey), current = await state(tx, id), now = await clock(tx);
      if (row.status !== "processing" || !row.dispatched || (current.status === "leased" && Date.parse(current.nextAttemptAt!) > now)) throw fail();
      await write(tx, row, { ...current, revision: current.revision + 1, status: "scheduled", token: null, nextAttemptAt: new Date(Math.max(now, queryFloor(row))).toISOString(), errorCode: null }, { actorId, note, manual: true });
      await tx.query("insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1::uuid,$2,$3::uuid,$4,$5::uuid)", [actorId, scope, key, fingerprint, id]);
      return { replayed: false };
    }); },
    claim(merchantKey, workerId, leaseSeconds) { return database.run(async tx => {
      if (!/^[0-9]{16,32}:2088[0-9]{12}$/u.test(merchantKey) || !/^[A-Za-z0-9_-]{1,64}$/u.test(workerId) || !Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 120) throw fail();
      const rows = (await tx.query<Row>(`${selection} and r.status='processing'
        and (d.id is null or d.occurred_at+interval '10 seconds'<=clock_timestamp())
        and (d.id is not null or not exists(${paymentWindow("r.payment_id", "r.id")}))
        and (s.metadata is null or (s.metadata->>'status' in('scheduled','retry_wait','leased') and (s.metadata->>'nextAttemptAt')::timestamptz<=clock_timestamp()))
        order by coalesce((s.metadata->>'nextAttemptAt')::timestamptz,r.requested_at),r.id limit 1 for update of r skip locked`, [merchantKey])).rows;
      if (!rows.length) return null;
      const row = await refund(tx, String(rows[0]!.id), merchantKey);
      // Separate refunds of one payment serialize admission; try-lock avoids reverse row-lock waits.
      if (!(await tx.query<{ acquired: boolean }>("select pg_try_advisory_xact_lock(hashtextextended($1,0)) as acquired", [`alipay-refund-payment:${row.payment_id}`])).rows[0]!.acquired) return null;
      const current = await state(tx, String(row.id)), now = await clock(tx);
      if (queryFloor(row) > now) return null;
      if (!row.dispatched) {
        const recent = (await tx.query<{ blocked: boolean }>(`select exists(${paymentWindow("$1::uuid", "$2::uuid")}) as blocked`, [row.payment_id,row.id])).rows[0]!.blocked;
        if (recent) return null;
      }
      // Re-read after the row lock: a concurrent event insert may have committed after the selection snapshot.
      if (["needs_review", "completed"].includes(current.status) || (current.nextAttemptAt && Date.parse(current.nextAttemptAt) > now)) return null;
      if (current.attempt >= 12 && current.status !== "scheduled") {
        await write(tx, row, { ...current, revision: current.revision + 1, status: "needs_review", token: null, nextAttemptAt: null, errorCode: "ALIPAY_REFUND_RETRY_BUDGET_EXHAUSTED" }); return null;
      }
      const next: State = { revision: current.revision + 1, attempt: current.attempt + 1, status: "leased", token: randomUUID(), nextAttemptAt: new Date(now + leaseSeconds * 1000).toISOString(), errorCode: null };
      await write(tx, row, next, { workerId });
      return { refundId: String(row.id), merchantKey, token: next.token!, revision: next.revision, attempt: next.attempt };
    }); },
    finish(leaseInput, outcomeInput) {
      const lease = structuredClone(leaseInput), outcome = structuredClone(outcomeInput);
      return database.run(async tx => {
        const row = await refund(tx, lease.refundId, lease.merchantKey), current = await state(tx, lease.refundId), now = await clock(tx);
        if (current.status !== "leased" || current.token !== lease.token || current.revision !== lease.revision || current.attempt !== lease.attempt || Date.parse(current.nextAttemptAt!) <= now) throw fail("ALIPAY_REFUND_LEASE_LOST");
        if (!["completed", "retry_wait", "needs_review"].includes(outcome.status) || (outcome.errorCode !== null && !/^[A-Z][A-Z0-9_]{1,79}$/u.test(outcome.errorCode))) throw fail();
        if (outcome.status === "completed" && row.status !== "succeeded") throw fail();
        const status = row.status === "succeeded" ? "completed" : outcome.status === "retry_wait" && current.attempt >= 12 ? "needs_review" : outcome.status;
        await write(tx, row, { ...current, revision: current.revision + 1, status, token: null,
          nextAttemptAt: status === "retry_wait" ? new Date(now + Math.min(1800, 30 * 2 ** Math.min(current.attempt - 1, 6)) * 1000).toISOString() : null,
          errorCode: status === "completed" ? null : current.attempt >= 12 && outcome.status === "retry_wait" ? "ALIPAY_REFUND_RETRY_BUDGET_EXHAUSTED" : outcome.errorCode });
      });
    },
  };
}
