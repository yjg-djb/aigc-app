import { createHash, randomUUID } from "node:crypto";
import { isDate } from "node:util/types";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { paymentError } from "../../context/payment.ts";
import type { WechatpayPrepayJournal, WechatpayPrepayRepository, WechatpayPrepayScope } from "../../context/wechatpay-prepay.ts";
import type { WechatpayAppActionRepository } from "../../context/wechatpay-app-action.ts";
import { createWechatpayPaymentReference } from "../../integrations/wechatpay-payment-fact.ts";

type Row = Record<string, unknown>;
const conflict = () => paymentError("微信预支付持久记录与当前请求不一致", 409, "WECHATPAY_PREPAY_CONFLICT");
const iso = (value: unknown) => value ? isDate(value) ? value.toISOString() : new Date(String(value)).toISOString() : null;
const hash = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
const sameRequest = (left: WechatpayPrepayScope["request"], right: WechatpayPrepayScope["request"]) =>
  (["localPaymentId", "orderId", "orderNo", "provider", "amountMinor", "currency", "expiresAt", "idempotencyKey"] as const).every(key => left[key] === right[key]);
const sameReference = (left: ReturnType<typeof createWechatpayPaymentReference>, right: ReturnType<typeof createWechatpayPaymentReference>) =>
  (["merchantId", "localPaymentId", "outTradeNo", "providerPaymentId"] as const).every(key => left[key] === right[key]);

async function locked(tx: QueryExecutor, scope: WechatpayPrepayScope) {
  const request = scope.request;
  await tx.query("select set_config('app.account_id',$1,true)", [scope.userId]);
  const payment = (await tx.query<Row>(`select p.* from payments p join orders o on o.id=p.order_id
    where p.id=$1::uuid and o.user_id=$2::uuid and p.idempotency_key=$3::uuid for update of p`,
  [request.localPaymentId, scope.userId, request.idempotencyKey])).rows[0];
  if (!payment) throw paymentError("支付意图不存在", 404, "PAYMENT_INTENT_NOT_FOUND");
  // Same lock ordering as provider fact application: payment, then order.
  const order = (await tx.query<Row>("select *,round(total*100)::bigint as total_minor from orders where id=$1::uuid for update", [payment.order_id])).rows[0];
  if (!order || payment.order_id !== request.orderId || order.order_no !== request.orderNo
    || payment.request_fingerprint !== scope.fingerprint || !hash(scope.fingerprint) || !hash(scope.contextHash)
    || request.provider !== "wechatpay" || payment.provider !== "wechatpay"
    || request.amountMinor !== Number(payment.amount_minor) || request.amountMinor !== Number(order.total_minor)
    || request.currency !== "CNY" || payment.currency !== request.currency || order.currency !== request.currency
    || request.expiresAt !== iso(order.payment_due_at)) throw conflict();
  const reference = createWechatpayPaymentReference(scope.merchantId, request.localPaymentId);
  const metadata = payment.metadata as Record<string, unknown>;
  const journal = metadata.wechatpay_prepay as WechatpayPrepayJournal | undefined;
  if (journal && (journal.version !== 1 || journal.contextHash !== scope.contextHash || !hash(journal.commandHash)
    || typeof journal.token !== "string" || !Number.isFinite(Date.parse(journal.startedAt))
    || payment.provider_payment_id !== reference.providerPaymentId)) throw conflict();
  return { payment, order, reference, journal };
}

function recovery(state: Awaited<ReturnType<typeof locked>>, journal: WechatpayPrepayJournal) {
  return { journal, receiptUsable: !!journal.receipt && state.payment.status === "pending"
    && state.order.status === "pending_payment" && state.order.payment_status === "unpaid"
    && Date.parse(journal.receipt.expiresAt) > Date.now() && Date.parse(iso(state.order.payment_due_at)!) > Date.now() };
}

/** Uses the existing private payments.metadata column (schema0093). No candidate migration or secrets.
 * Only this candidate writes the namespaced journal; public payment mappings omit metadata. */
export function createPostgresWechatpayPrepayRepository(database: Database): WechatpayPrepayRepository & WechatpayAppActionRepository {
  return {
    readAction(scope, issue) {
      const captured = structuredClone(scope);
      return database.run(async tx => {
        const state = await locked(tx, captured), journal = state.journal;
        if (!journal || !recovery(state, journal).receiptUsable) return null;
        const receipt = journal.receipt!;
        if (!sameRequest(receipt.request, captured.request) || !sameReference(receipt.reference, state.reference)
          || receipt.requestBodySha256 !== journal.commandHash) throw conflict();
        // Only the trusted synchronous signer runs while both authority rows remain locked.
        return issue(structuredClone(receipt));
      });
    },
    recover(scope) {
      const captured = structuredClone(scope);
      return database.run(async tx => { const state = await locked(tx, captured); return state.journal ? recovery(state, state.journal) : null; });
    },
    begin(scope, command) {
      // Snapshot before yielding to database code; do not retain mutable caller-owned objects.
      const captured = structuredClone(command), capturedScope = structuredClone(scope);
      return database.run(async tx => {
        const state = await locked(tx, capturedScope);
        if (!sameRequest(captured.request, capturedScope.request)
          || !sameReference(captured.reference, state.reference)
          || captured.method !== "POST" || captured.path !== "/v3/pay/transactions/app"
          || createHash("sha256").update(captured.body).digest("hex") !== captured.bodySha256) throw conflict();
        if (state.journal) {
          if (state.journal.commandHash !== captured.bodySha256) throw conflict();
          return { claimed: false, recovery: recovery(state, state.journal) };
        }
        if (state.payment.provider_payment_id || state.payment.status !== "pending" || state.order.status !== "pending_payment"
          || state.order.payment_status !== "unpaid" || Date.parse(iso(state.order.payment_due_at)!) - Date.now() < 65_000) throw conflict();
        const journal: WechatpayPrepayJournal = { version: 1, token: randomUUID(), contextHash: capturedScope.contextHash,
          commandHash: captured.bodySha256, startedAt: new Date().toISOString(), receipt: null };
        await tx.query(`update payments set provider_payment_id=$2,metadata=metadata||$3::jsonb,updated_at=now() where id=$1::uuid`,
        [capturedScope.request.localPaymentId, state.reference.providerPaymentId, JSON.stringify({ wechatpay_prepay: journal })]);
        // Atomic with the irrevocable dispatch claim: crashes can always query this original reference.
        await tx.query("insert into payment_query_jobs(payment_id,order_id) values($1::uuid,$2::uuid) on conflict(payment_id) do nothing",
        [capturedScope.request.localPaymentId, capturedScope.request.orderId]);
        return { claimed: true, recovery: recovery(state, journal) };
      });
    },
    save(scope, token, receipt) {
      const captured = structuredClone(receipt), capturedScope = structuredClone(scope);
      return database.run(async tx => {
        const state = await locked(tx, capturedScope), previous = state.journal;
        if (!previous || previous.token !== token || captured.provider !== "wechatpay"
          || captured.association !== "direct_transport_response" || captured.requestBodySha256 !== previous.commandHash
          || !sameReference(captured.reference, state.reference)
          || !sameRequest(captured.request, capturedScope.request)
          || !/^[A-Za-z0-9_-]{1,64}$/u.test(captured.prepayId) || !hash(captured.responseBodySha256)
          || typeof captured.signatureKeyId !== "string" || !captured.signatureKeyId
          || !Number.isFinite(Date.parse(captured.signedAt)) || !Number.isFinite(Date.parse(captured.receivedAt))
          || !Number.isFinite(Date.parse(captured.expiresAt))
          || Date.parse(captured.receivedAt) >= Date.parse(captured.expiresAt)
          || Date.parse(captured.expiresAt) > Date.parse(captured.receivedAt) + 2 * 60 * 60 * 1000
          || Date.parse(captured.expiresAt) > Date.parse(capturedScope.request.expiresAt!)) throw conflict();
        if (previous.receipt) {
          // jsonb does not preserve key ordering; compare canonical evidence field values.
          for (const key of ["prepayId", "requestBodySha256", "responseBodySha256", "signatureKeyId", "signedAt", "receivedAt", "expiresAt"] as const) {
            if (previous.receipt[key] !== captured[key]) throw conflict();
          }
          return recovery(state, previous);
        }
        const journal: WechatpayPrepayJournal = { ...previous, receipt: captured };
        // Evidence only: never change paid/failed status, fulfillment, or SDK client_action.
        await tx.query("update payments set metadata=metadata||$2::jsonb,provider_expires_at=$3::timestamptz,updated_at=now() where id=$1::uuid",
        [capturedScope.request.localPaymentId, JSON.stringify({ wechatpay_prepay: journal }), captured.expiresAt]);
        return recovery(state, journal);
      });
    },
  };
}
