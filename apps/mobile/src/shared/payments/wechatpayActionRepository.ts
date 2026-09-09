import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PaymentIntentReference, RecoveredPaymentIntent } from "./paymentTypes.ts";
import { decodeWechatpayAction, type WechatpayActionRead } from "./wechatpayActionDecoder.ts";

interface PaymentReads { recoverIntent(reference: PaymentIntentReference): Promise<RecoveredPaymentIntent>; }
interface Options {
  readonly appId: string; readonly merchantId: string; readonly sessionBinding: string;
  currentSessionBinding(): string | null;
  readonly now?: () => number;
}
const mismatch = () => new MobileApiError({ kind: "protocol", code: "WECHATPAY_ACTION_AUTHORITY_MISMATCH", message: "支付参数与当前订单不一致，请重新确认订单。" });
const unavailable = (): WechatpayActionRead => ({ status: "reconciliation_required", action: null });

/** Explicit candidate only. Uses the single API client, retains no action cache and never launches an SDK. */
export function createWechatpayActionRepository(client: MobileApiClient, payments: PaymentReads, options: Options) {
  const { appId, merchantId, sessionBinding, currentSessionBinding } = options, now = options.now ?? Date.now;
  if (typeof appId !== "string" || !/^[A-Za-z0-9]{1,32}$/u.test(appId) || typeof merchantId !== "string"
    || !/^[0-9]{1,32}$/u.test(merchantId) || typeof sessionBinding !== "string" || sessionBinding.length < 16) throw mismatch();
  function assertSession() {
    if (currentSessionBinding() !== sessionBinding) throw new MobileApiError({ kind: "authentication", code: "PAYMENT_SESSION_CHANGED", message: "安全会话已变更，请重新验证账号后读取订单。" });
  }
  function eligible(value: RecoveredPaymentIntent): boolean {
    const { attempt, authority: { order, gateway } } = value;
    return attempt.provider === "wechatpay" && attempt.status === "pending" && attempt.providerPaymentId !== null
      && order.status === "pending_payment" && order.paymentStatus === "unpaid" && order.paymentAnomaly === null
      && gateway.configured && gateway.providers.includes("wechatpay") && order.paymentDueAt !== null
      && Date.parse(order.paymentDueAt) - now() >= 5000 && attempt.providerExpiresAt !== null && Date.parse(attempt.providerExpiresAt) - now() >= 5000;
  }
  return Object.freeze({
    async read(referenceInput: PaymentIntentReference): Promise<WechatpayActionRead> {
      const reference = Object.freeze({ ...referenceInput });
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
      if (reference.provider !== "wechatpay" || !uuid.test(reference.orderId) || !uuid.test(reference.idempotencyKey)) throw mismatch();
      assertSession(); const original = await payments.recoverIntent(reference); assertSession();
      if (!eligible(original)) return unavailable();
      const attempt = original.attempt;
      if (attempt.orderId !== reference.orderId || original.authority.order.id !== reference.orderId) throw mismatch();
      const binding = { appId, merchantId, orderId: reference.orderId, attemptId: attempt.id, providerPaymentId: attempt.providerPaymentId! };
      const response = await client.request<unknown>(`/api/orders/${reference.orderId}/payment-intents/by-idempotency/${reference.idempotencyKey}/app-action`,
        { auth: "required", replayPolicy: "never", headers: { "Cache-Control": "no-store" }, assertSessionBinding: assertSession, expectedSessionBinding: sessionBinding });
      assertSession(); const parsed = decodeWechatpayAction(response, binding, now());
      if (parsed.status !== "ready") return parsed;
      const latest = await payments.recoverIntent(reference); assertSession();
      if (latest.attempt.id !== attempt.id || latest.attempt.providerPaymentId !== attempt.providerPaymentId
        || latest.attempt.amountMinor !== attempt.amountMinor || latest.attempt.currency !== attempt.currency
        || latest.attempt.createdAt !== attempt.createdAt || latest.authority.order.orderNo !== original.authority.order.orderNo
        || latest.authority.order.id !== reference.orderId || latest.attempt.orderId !== reference.orderId
        || latest.authority.order.totalMinor !== original.authority.order.totalMinor || latest.authority.order.currency !== original.authority.order.currency
        || Date.parse(latest.attempt.updatedAt) < Date.parse(attempt.updatedAt)) throw mismatch();
      if (!eligible(latest)) return unavailable();
      const expires = Date.parse(parsed.action.expiresAt);
      if (expires > Date.parse(latest.authority.order.paymentDueAt!) || expires > Date.parse(latest.attempt.providerExpiresAt!)) throw mismatch();
      // Validate again after the final authority reads; elapsed network time cannot revive an expired handoff.
      return decodeWechatpayAction(parsed, binding, now());
    },
  });
}
