import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PaymentIntentReference, RecoveredPaymentIntent } from "./paymentTypes.ts";
import { decodeAlipayAction, type AlipayActionRead } from "./alipayActionDecoder.ts";

interface PaymentReads { recoverIntent(reference: PaymentIntentReference): Promise<RecoveredPaymentIntent>; }
interface Options {
  readonly actionRoute?: "alipay-candidate" | "physical-commerce-candidate";
  readonly appId: string; readonly sellerId: string; readonly notifyUrl: string; readonly sessionBinding: string;
  currentSessionBinding(): string | null;
  readonly now?: () => number;
}
const mismatch = () => new MobileApiError({ kind: "protocol", code: "ALIPAY_ACTION_AUTHORITY_MISMATCH", message: "支付参数与当前订单不一致，请重新确认订单。" });
const unavailable = (): AlipayActionRead => ({ status: "reconciliation_required", action: null });

/** Candidate only: single API client, no credential cache, persistence or native SDK invocation. */
export function createAlipayActionRepository(client: MobileApiClient, payments: PaymentReads, options: Options) {
  const { appId, sellerId, notifyUrl, sessionBinding, currentSessionBinding } = options, now = options.now ?? Date.now;
  const route = options.actionRoute ?? "alipay-candidate";
  if (route !== "alipay-candidate" && route !== "physical-commerce-candidate") throw mismatch();
  const actionPath = route === "physical-commerce-candidate" ? "app-action" : "alipay-app-action";
  let url: URL; try { url = new URL(notifyUrl); } catch { throw mismatch(); }
  if (typeof appId !== "string" || typeof sellerId !== "string" || !/^[0-9]{16,32}$/u.test(appId) || !/^2088[0-9]{12}$/u.test(sellerId) || url.protocol !== "https:" || url.href !== notifyUrl || url.username || url.password || url.search || url.hash || notifyUrl.length > 255
    || typeof sessionBinding !== "string" || sessionBinding.length < 16 || typeof currentSessionBinding !== "function" || typeof now !== "function") throw mismatch();
  function assertSession() {
    if (currentSessionBinding() !== sessionBinding) throw new MobileApiError({ kind: "authentication", code: "PAYMENT_SESSION_CHANGED", message: "安全会话已变更，请重新验证账号后读取订单。" });
  }
  function bind(value: RecoveredPaymentIntent, reference: PaymentIntentReference) {
    const { attempt, authority: { order } } = value;
    if (attempt.orderId !== reference.orderId || order.id !== reference.orderId || attempt.provider !== "alipay" || attempt.amountMinor !== order.totalMinor || attempt.currency !== order.currency) throw mismatch();
  }
  function eligible(value: RecoveredPaymentIntent): boolean {
    const { attempt, authority: { order, gateway } } = value, at = now();
    return Number.isSafeInteger(at) && at >= 0 && attempt.status === "pending" && attempt.providerPaymentId !== null && order.status === "pending_payment" && order.paymentStatus === "unpaid"
      && order.paymentAnomaly === null && gateway.configured && gateway.providers.includes("alipay") && order.paymentDueAt !== null && Date.parse(order.paymentDueAt) - at >= 5000
      && attempt.providerExpiresAt !== null && Date.parse(attempt.providerExpiresAt) - at >= 5000;
  }
  return Object.freeze({
    async read(referenceInput: PaymentIntentReference): Promise<AlipayActionRead> {
      const reference = Object.freeze({ ...referenceInput }), uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
      if (reference.provider !== "alipay" || !uuid.test(reference.orderId) || !uuid.test(reference.idempotencyKey)) throw mismatch();
      assertSession(); const original = await payments.recoverIntent(reference); assertSession(); bind(original, reference);
      if (!eligible(original)) return unavailable();
      const attempt = original.attempt;
      const binding = { appId, sellerId, notifyUrl, orderId: reference.orderId, attemptId: attempt.id, idempotencyKey: reference.idempotencyKey,
        providerPaymentId: attempt.providerPaymentId!, amountMinor: attempt.amountMinor, currency: attempt.currency, orderDueAt: original.authority.order.paymentDueAt! };
      const response = await client.request<unknown>(`/api/orders/${reference.orderId}/payment-intents/by-idempotency/${reference.idempotencyKey}/${actionPath}`,
        { auth: "required", replayPolicy: "never", headers: { "Cache-Control": "no-store" }, assertSessionBinding: assertSession, expectedSessionBinding: sessionBinding });
      assertSession(); const parsed = decodeAlipayAction(response, binding, now()); if (parsed.status !== "ready") return parsed;
      const latest = await payments.recoverIntent(reference); assertSession(); bind(latest, reference);
      if (latest.attempt.id !== attempt.id || latest.attempt.providerPaymentId !== attempt.providerPaymentId || latest.attempt.amountMinor !== attempt.amountMinor || latest.attempt.currency !== attempt.currency
        || latest.attempt.createdAt !== attempt.createdAt || latest.authority.order.orderNo !== original.authority.order.orderNo || Date.parse(latest.attempt.updatedAt) < Date.parse(attempt.updatedAt)
        || latest.authority.order.paymentDueAt !== original.authority.order.paymentDueAt || latest.attempt.providerExpiresAt !== attempt.providerExpiresAt) throw mismatch();
      if (!eligible(latest)) return unavailable();
      if (parsed.action.expiresAt !== latest.attempt.providerExpiresAt) throw mismatch();
      return decodeAlipayAction(parsed, binding, now());
    },
  });
}
