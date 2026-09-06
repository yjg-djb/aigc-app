import type { IdentityPrincipal } from "../context/account.ts";
import { paymentError, paymentFingerprint, requirePaymentIdempotencyKey, requirePaymentUuid, type PaymentRepository, type ProviderIntentRequest } from "../context/payment.ts";
import type { WechatpayAppActionReadResult } from "../context/wechatpay-app-action.ts";

interface ActionService {
  read(userId: string, fingerprint: string, input: ProviderIntentRequest, description: string): Promise<WechatpayAppActionReadResult>;
}
/** Authenticated candidate facade: client supplies only its order and original idempotency key.
 * describeOrder is the same trusted server policy used at creation; mismatches fail the journal context check. */
export function createWechatpayAppActionReader(
  repository: Pick<PaymentRepository, "intentByIdempotencyKey" | "authority">,
  actions: ActionService,
  describeOrder: (request: ProviderIntentRequest) => string,
) {
  return Object.freeze({
    async read(principal: IdentityPrincipal, orderIdValue: unknown, keyValue: unknown): Promise<WechatpayAppActionReadResult> {
      const userId = requirePaymentUuid(principal.accountId, "账号"), orderId = requirePaymentUuid(orderIdValue, "订单");
      const key = requirePaymentIdempotencyKey(keyValue);
      const attempt = await repository.intentByIdempotencyKey(userId, orderId, key);
      if (!attempt) throw paymentError("未找到该支付意图", 404, "PAYMENT_INTENT_NOT_FOUND");
      const authority = await repository.authority(userId, orderId);
      if (!authority) throw paymentError("订单不存在", 404, "ORDER_NOT_FOUND");
      const order = authority.order;
      if (order.id !== orderId || attempt.orderId !== orderId || attempt.provider !== "wechatpay"
        || attempt.amountMinor !== order.totalMinor || attempt.currency !== order.currency) {
        throw paymentError("支付意图与订单不一致", 409, "PAYMENT_INTENT_ORDER_MISMATCH");
      }
      if (!attempt.providerPaymentId || attempt.status !== "pending" || order.status !== "pending_payment" || order.paymentStatus !== "unpaid") {
        return { status: "reconciliation_required", action: null };
      }
      const request = Object.freeze({ localPaymentId: attempt.id, orderId, orderNo: order.orderNo, provider: "wechatpay",
        amountMinor: order.totalMinor, currency: order.currency, expiresAt: order.paymentDueAt, idempotencyKey: key });
      // The action service revalidates this snapshot under payment/order locks before signing.
      return actions.read(userId, paymentFingerprint({ orderId, provider: "wechatpay" }), request, describeOrder(request));
    },
  });
}
