import type { IdentityPrincipal } from "../context/account.ts";
import { normalizePaymentIntent, paymentError, paymentFingerprint, requirePaymentIdempotencyKey, requirePaymentUuid,
  type PaymentGateway, type PaymentMutationResult, type PaymentRepository, type ProviderIntentRequest, type ProviderWebhookRequest } from "../context/payment.ts";
import type { WechatpayPrepayRepository } from "../context/wechatpay-prepay.ts";
import type { WechatpayAppActionRepository } from "../context/wechatpay-app-action.ts";
import { createWechatpayAppOrderHttpTransport } from "../integrations/wechatpay-app-order-http.ts";
import { createWechatpayQueryClient, type WechatpayQueryClientOptions } from "../integrations/wechatpay-order-query-http.ts";
import { createWechatpayPaymentFactVerifier } from "../integrations/wechatpay-payment-fact.ts";
import { createPaymentService } from "./payment-service.ts";
import { createPaymentQueryScheduler } from "./payment-query-scheduler.ts";
import { createWechatpayPrepayService } from "./wechatpay-prepay-service.ts";
import { createWechatpayAppActionService } from "./wechatpay-app-action-service.ts";
import { createWechatpayAppActionReader } from "./wechatpay-app-action-reader.ts";

export interface WechatpayPaymentCandidateOptions extends WechatpayQueryClientOptions {
  readonly apiV3Key: Buffer;
  readonly notifyUrl: string;
  readonly describeOrder: (request: ProviderIntentRequest) => string;
}
interface Maintenance { expirePendingOrders(limit: number, userId?: string): Promise<number>; }

/** Explicit, single-merchant candidate composition. No environment lookup, bootstrap registration or worker timer.
 * Local intent confirmation is separate from prepay receipt recovery, short-lived APP actions and collection facts. */
export function createWechatpayPaymentCandidate(repository: PaymentRepository,
  prepayRepository: WechatpayPrepayRepository & WechatpayAppActionRepository,
  options: WechatpayPaymentCandidateOptions, maintenance?: Maintenance) {
  if (typeof options?.describeOrder !== "function") throw paymentError("微信订单描述策略未配置", 503, "WECHATPAY_DESCRIPTION_POLICY_REQUIRED");
  const describeOrder = options.describeOrder;
  const query = createWechatpayQueryClient(options), notifications = createWechatpayPaymentFactVerifier(options);
  const prepay = createWechatpayPrepayService(prepayRepository, { ...options, transport: createWechatpayAppOrderHttpTransport(options) });
  const actions = createWechatpayAppActionReader(repository, createWechatpayAppActionService(prepayRepository, options), describeOrder);
  const gateway: PaymentGateway = Object.freeze({
    configured: true, state: Object.freeze({ configured: true, providers: Object.freeze(["wechatpay"]) }),
    supports: (provider: string) => provider === "wechatpay",
    async createIntent() { throw paymentError("微信创建必须绑定已认证账号和原请求", 503, "WECHATPAY_OWNED_CREATION_REQUIRED"); },
    queryPayment: query.queryPayment,
    async verifyWebhook(input: ProviderWebhookRequest) { return notifications.verifyWebhook(input); },
  });
  const base = createPaymentService(repository, gateway, maintenance);
  const service = Object.freeze({ ...base,
    async createIntent(principalInput: IdentityPrincipal, orderIdValue: unknown, body: unknown, keyValue: unknown): Promise<PaymentMutationResult> {
      const principal = Object.freeze({ ...principalInput, accountId: requirePaymentUuid(principalInput.accountId, "账号") });
      const orderId = requirePaymentUuid(orderIdValue, "订单"), input = normalizePaymentIntent(body), key = requirePaymentIdempotencyKey(keyValue);
      if (input.provider !== "wechatpay") throw paymentError("候选通道仅支持微信实物订单", 503, "PAYMENT_PROVIDER_NOT_AVAILABLE");
      const fingerprint = paymentFingerprint({ orderId, ...input });
      await base.authority(principal, orderId); // Existing principal, ownership and expiration maintenance.
      const reservation = await repository.reserveIntent(principal.accountId, orderId, input, key, fingerprint);
      if (reservation.attempt.status === "failed") throw paymentError("原支付意图已明确失败", 409, "PAYMENT_INTENT_TERMINAL");
      if (reservation.attempt.status === "pending" && reservation.order.status === "pending_payment" && reservation.order.paymentStatus === "unpaid") {
        const request: ProviderIntentRequest = Object.freeze({ localPaymentId: reservation.attempt.id, orderId,
          orderNo: reservation.order.orderNo, provider: input.provider, amountMinor: reservation.order.totalMinor,
          currency: reservation.order.currency, expiresAt: reservation.order.paymentDueAt, idempotencyKey: key });
        // The journal owns dispatch and recovery. Never short-circuit on providerPaymentId or call generic completeIntent.
        // Unknown transport/persistence errors propagate; they cannot mark this attempt failed or permit another POST.
        await prepay.create(principal.accountId, fingerprint, request, describeOrder(request));
      }
      const item = await repository.authority(principal.accountId, orderId);
      if (!item) throw paymentError("支付权威状态读取失败", 409, "PAYMENT_AUTHORITY_READ_FAILED");
      // 201/200 acknowledge the local idempotent intent, not a usable prepay session or collected money.
      return { status: reservation.created ? 201 : 200, item, replayed: !reservation.created };
    },
  });
  return Object.freeze({ service, actions, scheduler: createPaymentQueryScheduler(repository, gateway) });
}

export type WechatpayPaymentCandidate = ReturnType<typeof createWechatpayPaymentCandidate>;
