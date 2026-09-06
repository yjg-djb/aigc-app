import type { IdentityPrincipal } from "../context/account.ts";
import type { AlipayOrderRepository } from "../context/alipay-order.ts";
import { normalizePaymentIntent, paymentError, paymentFingerprint, requirePaymentIdempotencyKey, requirePaymentUuid,
  type PaymentGateway, type PaymentMutationResult, type PaymentRepository, type ProviderIntentRequest, type ProviderWebhookRequest } from "../context/payment.ts";
import { createAlipayQueryClient, type AlipayQueryClientOptions } from "../integrations/alipay-order-query-http.ts";
import { createAlipayPaymentNotificationVerifier } from "../integrations/alipay-payment-notification.ts";
import { createPaymentService } from "./payment-service.ts";
import { createPaymentQueryScheduler } from "./payment-query-scheduler.ts";
import { createAlipayOrderService } from "./alipay-order-service.ts";
import { createAlipayAppActionReader } from "./alipay-app-action-reader.ts";

export interface AlipayPaymentCandidateOptions extends AlipayQueryClientOptions {
  readonly notifyUrl: string;
  readonly describeOrder: (request: ProviderIntentRequest) => string;
}
interface Maintenance { expirePendingOrders(limit: number, userId?: string): Promise<number>; }

/** Explicit single-merchant candidate. No environment lookup, main registration or automatic worker. */
export function createAlipayPaymentCandidate(repository: PaymentRepository, orderRepository: AlipayOrderRepository,
  options: AlipayPaymentCandidateOptions, maintenance?: Maintenance) {
  if (typeof options?.describeOrder !== "function") throw paymentError("支付宝订单描述策略未配置", 503, "ALIPAY_DESCRIPTION_POLICY_REQUIRED");
  const describeOrder = options.describeOrder, query = createAlipayQueryClient(options), notifications = createAlipayPaymentNotificationVerifier(options);
  const orders = createAlipayOrderService(orderRepository, options);
  const actions = createAlipayAppActionReader(repository, orders, describeOrder);
  const gateway: PaymentGateway = Object.freeze({
    configured: true, state: Object.freeze({ configured: true, providers: Object.freeze(["alipay"]) }), supports: (provider: string) => provider === "alipay",
    async createIntent() { throw paymentError("支付宝创建必须绑定已认证账号和原请求", 503, "ALIPAY_OWNED_CREATION_REQUIRED"); },
    queryPayment: query.queryPayment,
    async verifyWebhook(input: ProviderWebhookRequest) { return notifications.verifyWebhook(input); },
  });
  const base = createPaymentService(repository, gateway, maintenance);
  const service = Object.freeze({ ...base,
    async refresh(principalInput: IdentityPrincipal, orderIdValue: unknown) {
      const principal = Object.freeze({ ...principalInput, accountId: requirePaymentUuid(principalInput.accountId, "账号") });
      const orderId = requirePaymentUuid(orderIdValue, "订单");
      try { return await base.refresh(principal, orderId); }
      catch (error) {
        // A verified notification may settle the attempt before the App returns to query it.
        // Only that missing-query-target case may resolve from a fresh owned collection fact.
        if (error instanceof Error && "code" in error && error.code === "PAYMENT_QUERY_TARGET_NOT_FOUND") {
          const authority = await base.authority(principal, orderId);
          if (["paid", "refunding", "refunded"].includes(authority.order.paymentStatus)) return authority;
        }
        throw error;
      }
    },
    async createIntent(principalInput: IdentityPrincipal, orderIdValue: unknown, body: unknown, keyValue: unknown): Promise<PaymentMutationResult> {
      const principal = Object.freeze({ ...principalInput, accountId: requirePaymentUuid(principalInput.accountId, "账号") });
      const orderId = requirePaymentUuid(orderIdValue, "订单"), input = normalizePaymentIntent(body), key = requirePaymentIdempotencyKey(keyValue);
      if (input.provider !== "alipay") throw paymentError("候选通道仅支持支付宝实物订单", 503, "PAYMENT_PROVIDER_NOT_AVAILABLE");
      const fingerprint = paymentFingerprint({ orderId, ...input });
      await base.authority(principal, orderId); // Existing identity, ownership and expiry maintenance.
      const reservation = await repository.reserveIntent(principal.accountId, orderId, input, key, fingerprint);
      if (reservation.attempt.status === "failed") throw paymentError("原支付意图已明确失败", 409, "PAYMENT_INTENT_TERMINAL");
      if (reservation.attempt.status === "pending" && reservation.order.status === "pending_payment" && reservation.order.paymentStatus === "unpaid") {
        const request: ProviderIntentRequest = Object.freeze({ localPaymentId: reservation.attempt.id, orderId, orderNo: reservation.order.orderNo, provider: "alipay",
          amountMinor: reservation.order.totalMinor, currency: reservation.order.currency, expiresAt: reservation.order.paymentDueAt, idempotencyKey: key });
        // The private journal owns preparation/recovery, even when the reference already exists.
        // Storage uncertainty propagates; never call generic completeIntent or mark an uncertain attempt failed.
        await orders.prepare(principal.accountId, fingerprint, request, describeOrder(request));
      }
      const item = await repository.authority(principal.accountId, orderId);
      if (!item) throw paymentError("支付权威状态读取失败", 409, "PAYMENT_AUTHORITY_READ_FAILED");
      // Acknowledge only the local idempotent intent, not channel creation, SDK readiness or collected money.
      return { status: reservation.created ? 201 : 200, item, replayed: !reservation.created };
    },
  });
  return Object.freeze({ service, actions, scheduler: createPaymentQueryScheduler(repository, gateway) });
}
export type AlipayPaymentCandidate = ReturnType<typeof createAlipayPaymentCandidate>;
