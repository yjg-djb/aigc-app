import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import type { AlipayRefundCheckpoint, AlipayRefundCommandRepository, AlipayRefundPrepared, AlipayRefundPolicy } from "../../context/alipay-refund-command.ts";
import type { AlipayRefundObservation } from "../../integrations/alipay-refund.ts";
import { alipayReference, captureAlipayMerchant } from "../../integrations/alipay-app-order.ts";
import { validateAlipayRefundReason } from "../../integrations/alipay-refund.ts";

type Row = Record<string, unknown>;
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)]));
  return value;
}
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
const fail = (code = "ALIPAY_REFUND_COMMAND_CONFLICT") => Object.assign(new Error("支付宝退款持久上下文不可用或已变化"), { code, statusCode: 409, expose: true, retryable: false });
const source = (id: string, suffix: string) => `alipay-refund-v1:${id}:${suffix}`;
function minor(value: unknown): number {
  const text = String(value);
  if (!/^(?:0|[1-9][0-9]*)\.\d{2}$/u.test(text)) throw fail();
  const [whole, cents] = text.split("."), amount = Number(whole) * 100 + Number(cents);
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 2_147_483_647) throw fail();
  return amount;
}
async function locked(tx: QueryExecutor, refundId: string, policy: AlipayRefundPolicy) {
  // Match the existing after-sale -> payment -> refund order; no network work while locked.
  const pointer = (await tx.query<Row>("select after_sale_id,payment_id from payment_refunds where id=$1::uuid", [refundId])).rows[0];
  if (!pointer) throw fail("ALIPAY_REFUND_RECORD_NOT_FOUND");
  const sale = (await tx.query<Row>("select * from after_sale_requests where id=$1::uuid for update", [pointer.after_sale_id])).rows[0];
  const payment = (await tx.query<Row>("select * from payments where id=$1::uuid for update", [pointer.payment_id])).rows[0];
  const refund = (await tx.query<Row>("select * from payment_refunds where id=$1::uuid for update", [refundId])).rows[0];
  if (!sale || !payment || !refund || refund.after_sale_id !== sale.id || refund.payment_id !== payment.id
    || refund.order_id !== sale.order_id || payment.order_id !== sale.order_id || refund.provider !== "alipay" || payment.provider !== "alipay"
    || refund.currency !== "CNY" || payment.currency !== "CNY" || refund.status !== "processing" || sale.status !== "refund_processing"
    || !["cancel_refund", "refund_only", "return_refund"].includes(String(sale.request_type))
    || !["succeeded", "partially_refunded"].includes(String(payment.status)) || !refund.requested_by) throw fail();
  const owner = (await tx.query<Row>("select user_id,currency,payment_status from orders where id=$1::uuid", [sale.order_id])).rows[0];
  if (!owner || owner.user_id !== sale.user_id || owner.currency !== "CNY" || !["paid", "partially_refunded"].includes(String(owner.payment_status))) throw fail();
  const totalMinor = minor(payment.amount), refundMinor = minor(refund.amount);
  if (totalMinor !== Number(payment.amount_minor) || refundMinor !== minor(sale.approved_amount) || refundMinor > totalMinor) throw fail();
  const other = (await tx.query<Row>("select coalesce(sum(amount),0)::numeric(12,2) as amount from payment_refunds where payment_id=$1::uuid and status in('pending','processing','succeeded')", [payment.id])).rows[0]!;
  if (minor(other.amount) > totalMinor) throw fail("ALIPAY_REFUND_AMOUNT_EXCEEDS_AVAILABLE");
  if ((await tx.query("select id from payment_refund_commands where refund_id=$1::uuid limit 1", [refundId])).rows.length) throw fail("ALIPAY_REFUND_COMMAND_OWNER_CONFLICT");
  const reference = alipayReference(policy, String(payment.id));
  if (payment.provider_payment_id !== reference.providerPaymentId) throw fail();
  const facts = (await tx.query<Row>(`select distinct metadata->>'trade_no' as trade_no from payment_provider_events
    where payment_id=$1::uuid and order_id=$2::uuid and provider='alipay' and provider_payment_id=$3 and outcome='succeeded'
    and signature_verified=true and verification_method in('provider_query','webhook_signature') and amount_minor=$4 and currency='CNY'
    and metadata->>'app_id'=$5 and metadata->>'seller_id'=$7 and metadata->>'out_trade_no'=$6 limit 2`,
  [payment.id, sale.order_id, reference.providerPaymentId, totalMinor, policy.appId, reference.outTradeNo, policy.sellerId])).rows;
  if (facts.length !== 1 || typeof facts[0]!.trade_no !== "string" || !/^[0-9]{16,64}$/u.test(facts[0]!.trade_no)) throw fail("ALIPAY_REFUND_PAYMENT_FACT_UNAVAILABLE");
  const fact = (await tx.query<Row>(`select id from payment_provider_events where payment_id=$1::uuid and order_id=$2::uuid
    and provider='alipay' and provider_payment_id=$3 and outcome='succeeded' and signature_verified=true
    and verification_method in('provider_query','webhook_signature') and amount_minor=$4 and currency='CNY'
    and metadata->>'app_id'=$5 and metadata->>'seller_id'=$8 and metadata->>'out_trade_no'=$6 and metadata->>'trade_no'=$7 order by received_at,id limit 1`,
  [payment.id, sale.order_id, reference.providerPaymentId, totalMinor, policy.appId, reference.outTradeNo, facts[0]!.trade_no, policy.sellerId])).rows[0]!;
  return { sale, refund, request: { localRefundId: refundId, localPaymentId: String(payment.id), orderId: String(sale.order_id),
    providerPaymentId: reference.providerPaymentId, transactionId: facts[0]!.trade_no, totalMinor, refundMinor, currency: "CNY" as const }, factId: String(fact.id) };
}
async function evidence(tx: QueryExecutor, refundId: string, suffix: string) {
  return (await tx.query<Row>("select metadata from payment_refund_events where refund_id=$1::uuid and source_event_key=$2", [refundId, source(refundId, suffix)])).rows[0]?.metadata as Record<string, unknown> | undefined;
}
async function checkpoint(tx: QueryExecutor, prepared: AlipayRefundPrepared): Promise<AlipayRefundCheckpoint> {
  const dispatched = !!await evidence(tx, prepared.refundId, "dispatched");
  const latest = (await tx.query<Row>(`select metadata from payment_refund_events where refund_id=$1::uuid and provider='alipay'
    and event_type='alipay_candidate_observation' order by (metadata->>'revision')::bigint desc limit 1`, [prepared.refundId])).rows[0]?.metadata as { observation: AlipayRefundObservation; revision: number } | undefined;
  return { prepared, dispatched, observation: latest?.observation ?? null, revision: latest?.revision ?? 0 };
}
async function insert(tx: QueryExecutor, state: Awaited<ReturnType<typeof locked>>, suffix: string, eventType: string, payload: unknown, hash: string, verified = false) {
  await tx.query(`insert into payment_refund_events(refund_id,after_sale_id,source_event_key,event_type,provider,payload_hash,signature_verified,occurred_at,metadata)
    values($1::uuid,$2::uuid,$3,$4,'alipay',$5,$6,clock_timestamp(),$7::jsonb)`,
  [state.refund.id, state.sale.id, source(String(state.refund.id), suffix), eventType, hash, verified, JSON.stringify(payload)]);
}
async function validate(tx: QueryExecutor, prepared: AlipayRefundPrepared) {
  const state = await locked(tx, prepared.refundId, prepared.policy), stored = await evidence(tx, prepared.refundId, "prepared");
  if (!stored || digest(stored) !== digest(prepared) || digest(state.request) !== digest(prepared.request)) throw fail();
  return state;
}
export async function prepareAlipayRefundCommandTx(tx: QueryExecutor, refundId: string, policy: AlipayRefundPolicy): Promise<AlipayRefundCheckpoint> {
        captureAlipayMerchant(policy); validateAlipayRefundReason(policy.reason);
        if (![policy.signatureKeySha256, policy.signingKeySha256].every(value => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value))) throw fail();
        const state = await locked(tx, refundId, policy);
        const existing = await evidence(tx, refundId, "prepared");
        const content = { version: 1 as const, refundId, paymentFactId: existing ? String(existing.paymentFactId) : state.factId, request: state.request, policy };
        const prepared = { ...content, fingerprint: digest(content) };
        if (existing) { if (digest(existing) !== digest(prepared)) throw fail(); }
        else {
          if (state.refund.provider_refund_id) throw fail();
          const role = (await tx.query("select r.user_id from account_roles r join profiles p on p.id=r.user_id where r.user_id=$1::uuid and r.role='admin' and r.active=true and p.account_status='active' for share of r,p", [state.refund.requested_by])).rows;
          if (!role.length) throw fail("ALIPAY_REFUND_APPROVAL_UNAVAILABLE");
          await insert(tx, state, "prepared", "alipay_candidate_prepared", prepared, prepared.fingerprint);
        }
        return checkpoint(tx, prepared);
}
/** Candidate journal in existing append-only financial evidence; no migration, worker activation or settlement. */
export function createPostgresAlipayRefundCommandRepository(database: Database): AlipayRefundCommandRepository {
  return {
    prepare(refundId, policyInput) {
      const policy = structuredClone(policyInput);
      return database.run(async tx => {
        return prepareAlipayRefundCommandTx(tx, refundId, policy);
      });
    },
    claim(input) {
      const prepared = structuredClone(input);
      return database.run(async tx => {
        const state = await validate(tx, prepared), current = await checkpoint(tx, prepared);
        if (current.dispatched) return { claimed: false, checkpoint: current };
        if (state.refund.provider_refund_id || !(await tx.query("select r.user_id from account_roles r join profiles p on p.id=r.user_id where r.user_id=$1::uuid and r.role='admin' and r.active=true and p.account_status='active' for share of r,p", [state.refund.requested_by])).rows.length) throw fail("ALIPAY_REFUND_APPROVAL_UNAVAILABLE");
        await insert(tx, state, "dispatched", "alipay_candidate_dispatched", { fingerprint: prepared.fingerprint }, prepared.fingerprint);
        return { claimed: true, checkpoint: { ...current, dispatched: true } };
      });
    },
    save(input, kind, value) {
      const prepared = structuredClone(input), observation = structuredClone(value);
      return database.run(async tx => {
        const state = await validate(tx, prepared), current = await checkpoint(tx, prepared), request = prepared.request;
        const iso = (value: unknown): value is string => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
        const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
        if (!current.dispatched || observation.provider !== "alipay" || observation.localRefundId !== request.localRefundId
          || observation.providerPaymentId !== request.providerPaymentId || observation.transactionId !== request.transactionId
          || observation.outRequestNo !== request.localRefundId.replaceAll("-", "") || observation.totalMinor !== request.totalMinor
          || observation.refundMinor !== request.refundMinor || observation.currency !== "CNY"
          || observation.signatureKeySha256 !== prepared.policy.signatureKeySha256 || observation.responseFreshness !== "trusted_direct_exchange"
          || !hash(observation.payloadHash) || !hash(observation.signedBodySha256) || !iso(observation.observedAt)
          || (kind !== "accepted" && kind !== "observed")) throw fail();
        if (kind === "accepted") {
          if (observation.status !== "query_required" || observation.succeededAt !== null
            || !Number.isSafeInteger(observation.cumulativeRefundMinor) || observation.cumulativeRefundMinor! < 0 || observation.cumulativeRefundMinor! > request.totalMinor
            || ![null, "Y", "N"].includes(observation.fundChange)
            || (observation.fundChange === "Y" && observation.cumulativeRefundMinor! < request.refundMinor)) throw fail();
        } else if (observation.status !== "succeeded" || observation.cumulativeRefundMinor !== null || observation.fundChange !== null
          || (observation.succeededAt !== null && (!iso(observation.succeededAt) || Date.parse(observation.succeededAt) > Date.parse(observation.observedAt) + 300000))) throw fail();
        const previous = current.observation;
        if (previous && (observation.observedAt < previous.observedAt || (previous.status === "succeeded"
          && (observation.status !== "succeeded" || (previous.succeededAt !== null && observation.succeededAt !== previous.succeededAt))))) throw fail();
        const suffix = `observation:${kind}:${observation.signatureKeySha256}:${observation.observedAt}:${observation.payloadHash}`;
        const replay = await evidence(tx, prepared.refundId, suffix);
        if (replay) { if (digest(replay.observation) !== digest(observation)) throw fail(); return current; }
        const revision = current.revision + 1;
        await insert(tx, state, suffix, "alipay_candidate_observation", { kind, revision, observation }, observation.payloadHash, true);
        return { ...current, observation, revision };
      });
    },
  };
}
