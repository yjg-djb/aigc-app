import { createHash } from "node:crypto";
import { isDate } from "node:util/types";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { paymentError, requirePaymentUuid } from "../../context/payment.ts";
import type { AlipayOrderJournal, AlipayOrderRecovery, AlipayOrderRepository, AlipayOrderScope, AlipayPreparedOrder } from "../../context/alipay-order.ts";
import { alipayReference, captureAlipayIntent, captureAlipayMerchant } from "../../integrations/alipay-app-order.ts";

type Row = Record<string, unknown>;
const conflict = () => paymentError("支付宝订单持久记录与原请求不一致", 409, "ALIPAY_ORDER_CONFLICT");
const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
function iso(value: unknown): string | null {
  if (value == null) return null;
  const at = isDate(value) ? value.getTime() : Date.parse(String(value));
  if (!Number.isFinite(at)) throw conflict(); return new Date(at).toISOString();
}
function capture(scope: AlipayOrderScope): AlipayOrderScope {
  const value = structuredClone(scope);
  if (!hash(value.fingerprint) || !hash(value.contextHash)) throw conflict();
  return Object.freeze({ ...value, userId: requirePaymentUuid(value.userId, "账号"), merchant: captureAlipayMerchant(value.merchant), request: captureAlipayIntent(value.request) });
}
async function locked(tx: QueryExecutor, scope: AlipayOrderScope) {
  const request = scope.request;
  await tx.query("select set_config('app.account_id',$1,true)", [scope.userId]);
  const payment = (await tx.query<Row>(`select p.* from payments p join orders o on o.id=p.order_id
    where p.id=$1::uuid and o.user_id=$2::uuid and p.idempotency_key=$3::uuid for update of p`, [request.localPaymentId, scope.userId, request.idempotencyKey])).rows[0];
  if (!payment) throw paymentError("支付意图不存在", 404, "PAYMENT_INTENT_NOT_FOUND");
  // Same payment-then-order lock order as authenticated provider facts.
  const order = (await tx.query<Row>("select *,round(total*100)::bigint as total_minor from orders where id=$1::uuid for update", [payment.order_id])).rows[0];
  if (!order || payment.order_id !== request.orderId || order.user_id !== scope.userId || order.order_no !== request.orderNo || payment.request_fingerprint !== scope.fingerprint || payment.provider !== "alipay" ||
      request.amountMinor !== Number(payment.amount_minor) || request.amountMinor !== Number(order.total_minor) || payment.currency !== "CNY" || order.currency !== "CNY" || request.expiresAt !== iso(order.payment_due_at)) throw conflict();
  const reference = alipayReference(scope.merchant, request.localPaymentId);
  const metadata = payment.metadata as Row;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) throw conflict();
  // clock_timestamp is sampled after lock acquisition; transaction-start time can be stale after waiting.
  const at = Date.parse(iso((await tx.query<Row>("select clock_timestamp() as at")).rows[0]?.at)!);
  if (!Number.isFinite(at)) throw conflict();
  return { payment, order, reference, journal: metadata.alipay_app_order as AlipayOrderJournal | undefined, at };
}
function validate(command: AlipayPreparedOrder, scope: AlipayOrderScope, at: number): void {
  if (!command || command.provider !== "alipay" || command.kind !== "app_order_string" || !command.request || !command.reference ||
      (["localPaymentId", "orderId", "orderNo", "provider", "amountMinor", "currency", "expiresAt", "idempotencyKey"] as const).some(name => command.request[name] !== scope.request[name]) ||
      command.reference.providerPaymentId !== alipayReference(scope.merchant, scope.request.localPaymentId).providerPaymentId || command.reference.appId !== scope.merchant.appId || command.reference.sellerId !== scope.merchant.sellerId ||
      command.reference.localPaymentId !== scope.request.localPaymentId || command.reference.outTradeNo !== scope.request.localPaymentId.replaceAll("-", "") ||
      typeof command.orderString !== "string" || command.orderString.length > 8192 || !hash(command.orderStringSha256) || createHash("sha256").update(command.orderString).digest("hex") !== command.orderStringSha256 ||
      typeof command.signedAt !== "string" || iso(command.signedAt) !== command.signedAt || Date.parse(command.signedAt) > at + 300000 ||
      command.effectiveExpiresAt !== new Date(Math.floor(Date.parse(scope.request.expiresAt!) / 60000) * 60000).toISOString() || Date.parse(command.signedAt) >= Date.parse(command.effectiveExpiresAt)) throw conflict();
}
function usable(state: Awaited<ReturnType<typeof locked>>, expiresAt: string): boolean {
  return state.payment.status === "pending" && state.order.status === "pending_payment" && state.order.payment_status === "unpaid" && Date.parse(expiresAt) - state.at >= 60000;
}
function recovery(state: Awaited<ReturnType<typeof locked>>, scope: AlipayOrderScope): AlipayOrderRecovery | null {
  const journal = state.journal;
  if (journal === undefined) return null;
  if (!journal || journal.version !== 1 || journal.contextHash !== scope.contextHash || state.payment.provider_payment_id !== state.reference.providerPaymentId) throw conflict();
  validate(journal.command, scope, state.at);
  if (iso(state.payment.provider_expires_at) !== journal.command.effectiveExpiresAt) throw conflict();
  return usable(state, journal.command.effectiveExpiresAt)
    ? { status: "ready", command: structuredClone(journal.command), replayed: true }
    : { status: "reconciliation_required", command: null, replayed: true };
}

/** Private namespaced metadata, reference and query job commit atomically; no public client_action or new schema. */
export function createPostgresAlipayOrderRepository(database: Database): AlipayOrderRepository {
  return Object.freeze({
    recover(scope: AlipayOrderScope) {
      const captured = capture(scope);
      return database.run(async tx => recovery(await locked(tx, captured), captured) ?? { status: "reconciliation_required" as const, command: null, replayed: false });
    },
    prepare(scope: AlipayOrderScope, issue: (databaseNow: number) => AlipayPreparedOrder | Promise<AlipayPreparedOrder>) {
      const captured = capture(scope);
      return database.run(async tx => {
        const state = await locked(tx, captured), existing = recovery(state, captured);
        if (existing) return existing;
        // A pre-existing provider reference without this journal is uncertain legacy/candidate state, not permission to regenerate.
        const effectiveExpiry = new Date(Math.floor(Date.parse(captured.request.expiresAt!) / 60000) * 60000).toISOString();
        if (state.payment.provider_payment_id || !usable(state, effectiveExpiry)) return { status: "reconciliation_required" as const, command: null, replayed: false };
        const command = structuredClone(await issue(state.at)); validate(command, captured, state.at);
        state.at = Date.parse(iso((await tx.query<Row>("select clock_timestamp() as at")).rows[0]?.at)!);
        if (!Number.isFinite(state.at)) throw conflict();
        if (!usable(state, command.effectiveExpiresAt)) return { status: "reconciliation_required" as const, command: null, replayed: false };
        const journal: AlipayOrderJournal = { version: 1, contextHash: captured.contextHash, command };
        await tx.query("update payments set provider_payment_id=$2,provider_expires_at=$3::timestamptz,metadata=metadata||$4::jsonb,updated_at=now() where id=$1::uuid", [captured.request.localPaymentId, state.reference.providerPaymentId, command.effectiveExpiresAt, JSON.stringify({ alipay_app_order: journal })]);
        await tx.query("insert into payment_query_jobs(payment_id,order_id) values($1::uuid,$2::uuid) on conflict(payment_id) do nothing", [captured.request.localPaymentId, captured.request.orderId]);
        return { status: "ready" as const, command, replayed: false };
      });
    },
  });
}
