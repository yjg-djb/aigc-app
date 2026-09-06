import type { IdentityPrincipal } from "../context/account.ts";
import type { AlipayAppActionReadResult } from "../context/alipay-app-action.ts";
import type { AlipayOrderRecovery } from "../context/alipay-order.ts";
import { paymentError, paymentFingerprint, requirePaymentIdempotencyKey, requirePaymentUuid, type PaymentRepository, type ProviderIntentRequest } from "../context/payment.ts";

interface OrderRecovery {
  recover(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string): Promise<AlipayOrderRecovery>;
}
/** Authenticated candidate facade. Only the order and original key come from the client.
 * The trusted description policy must match creation; recovery rechecks authority under row locks. */
export function createAlipayAppActionReader(
  repository: Pick<PaymentRepository, "intentByIdempotencyKey" | "authority">,
  orders: OrderRecovery,
  describeOrder: (request: ProviderIntentRequest) => string,
) {
  if (typeof describeOrder !== "function") throw paymentError("支付宝订单描述策略未配置", 503, "ALIPAY_DESCRIPTION_POLICY_REQUIRED");
  return Object.freeze({
    async read(principal: IdentityPrincipal, orderIdValue: unknown, keyValue: unknown): Promise<AlipayAppActionReadResult> {
      const userId = requirePaymentUuid(principal.accountId, "账号"), orderId = requirePaymentUuid(orderIdValue, "订单"), key = requirePaymentIdempotencyKey(keyValue);
      const attempt = await repository.intentByIdempotencyKey(userId, orderId, key);
      if (!attempt) throw paymentError("未找到该支付意图", 404, "PAYMENT_INTENT_NOT_FOUND");
      const authority = await repository.authority(userId, orderId);
      if (!authority) throw paymentError("订单不存在", 404, "ORDER_NOT_FOUND");
      const order = authority.order;
      if (order.id !== orderId || attempt.orderId !== orderId || attempt.provider !== "alipay" || attempt.amountMinor !== order.totalMinor || attempt.currency !== order.currency) {
        throw paymentError("支付意图与订单不一致", 409, "PAYMENT_INTENT_ORDER_MISMATCH");
      }
      if (!attempt.providerPaymentId || attempt.status !== "pending" || order.status !== "pending_payment" || order.paymentStatus !== "unpaid") {
        return { status: "reconciliation_required", action: null };
      }
      const request: ProviderIntentRequest = Object.freeze({ localPaymentId: attempt.id, orderId, orderNo: order.orderNo, provider: "alipay", amountMinor: order.totalMinor, currency: order.currency, expiresAt: order.paymentDueAt, idempotencyKey: key });
      const recovered = await orders.recover(userId, paymentFingerprint({ orderId, provider: "alipay" }), request, describeOrder(request));
      if (recovered.status !== "ready") return { status: "reconciliation_required", action: null };
      const command = recovered.command;
      // Project only the handoff contract, never the private journal, full command or arbitrary metadata.
      return { status: "ready", action: Object.freeze({ version: 1, type: "alipay_app", localPaymentId: command.request.localPaymentId, orderId: command.request.orderId,
        idempotencyKey: command.request.idempotencyKey, providerPaymentId: command.reference.providerPaymentId, issuedAt: command.signedAt, expiresAt: command.effectiveExpiresAt,
        parameters: Object.freeze({ orderString: command.orderString }) }) };
    },
  });
}
