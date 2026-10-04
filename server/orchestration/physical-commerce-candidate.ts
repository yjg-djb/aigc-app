import { createRefundFinanceAuthorizer, type RefundFinanceRepository } from "./refund-finance-authorizer.ts";
import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { normalizePaymentIntent, paymentError, requirePaymentUuid, type PaymentGateway, type PaymentRepository } from "../context/payment.ts";
import { createWechatpayQueryClient } from "../integrations/wechatpay-order-query-http.ts";
import { createAlipayQueryClient } from "../integrations/alipay-order-query-http.ts";
import { createWechatpayPaymentFactVerifier } from "../integrations/wechatpay-payment-fact.ts";
import { createAlipayPaymentNotificationVerifier } from "../integrations/alipay-payment-notification.ts";
import { createPaymentService } from "./payment-service.ts";
import { createWechatpayPaymentCandidate } from "./wechatpay-payment-candidate.ts";
import { createAlipayPaymentCandidate } from "./alipay-payment-candidate.ts";
import { createWechatpayRefundCandidate } from "./wechatpay-refund-candidate.ts";
import { createAlipayRefundCandidate } from "./alipay-refund-candidate.ts";

export type PhysicalPaymentProvider = "wechatpay" | "alipay";
export function physicalPaymentProvider(value: unknown): PhysicalPaymentProvider {
  if (value !== "wechatpay" && value !== "alipay") throw paymentError("原支付渠道不可用", 409, "PHYSICAL_COMMERCE_PROVIDER_UNAVAILABLE");
  return value;
}
export interface PhysicalCommerceRepositories {
  readonly platform?: RefundFinanceRepository;
  readonly claimOriginalQueryJob: (workerId: string, leaseSeconds: number, providers: readonly string[], scope: { readonly wechatpayMerchantId: string; readonly alipayAppId: string; readonly alipaySellerId: string }) => ReturnType<PaymentRepository["claimQueryJob"]>;
  readonly refundRouting: { resolve(actorId: string, kind: "after_sale" | "refund", id: string): Promise<string> };
  readonly payments: PaymentRepository & { reserveOriginalIntent: PaymentRepository["reserveIntent"] };
  readonly wechatpay: { readonly payments: Parameters<typeof createWechatpayPaymentCandidate>[1]; readonly refunds: Parameters<typeof createWechatpayRefundCandidate>[0] };
  readonly alipay: { readonly payments: Parameters<typeof createAlipayPaymentCandidate>[1]; readonly refunds: Parameters<typeof createAlipayRefundCandidate>[0] };
}
type WechatOptions = Parameters<typeof createWechatpayPaymentCandidate>[2] & Omit<Parameters<typeof createWechatpayRefundCandidate>[1], "notifyUrl"> & { readonly refundNotifyUrl: string };
type AlipayOptions = Parameters<typeof createAlipayPaymentCandidate>[2] & Parameters<typeof createAlipayRefundCandidate>[1];
export interface PhysicalCommerceCandidateOptions {
  readonly enabled?: boolean;
  // One captured merchant/key/transport scope per provider for both collection and refund.
  readonly wechatpay: WechatOptions;
  readonly alipay: AlipayOptions;
}

/** Explicit opt-in only. No environment reads, main registration, timer or channel fallback. */
export function createPhysicalCommerceCandidate(repositories: PhysicalCommerceRepositories, options?: PhysicalCommerceCandidateOptions,
  maintenance?: Parameters<typeof createWechatpayPaymentCandidate>[3]) {
  if (options?.enabled !== true) return null;
  if (typeof repositories.payments.reserveOriginalIntent !== "function") throw paymentError("原单预约边界未配置", 503, "PHYSICAL_COMMERCE_RESERVATION_REQUIRED");
  if (typeof repositories.claimOriginalQueryJob !== "function") throw paymentError("原商户查单范围未配置", 503, "PHYSICAL_COMMERCE_QUERY_SCOPE_REQUIRED");
  const wx = { ...options.wechatpay }, ali = { ...options.alipay };
  const queryScope = Object.freeze({ wechatpayMerchantId: wx.merchantId, alipayAppId: ali.appId, alipaySellerId: ali.sellerId });
  const repository: PaymentRepository = { ...repositories.payments, reserveIntent: repositories.payments.reserveOriginalIntent,
    claimQueryJob: (workerId, leaseSeconds, providers) => repositories.claimOriginalQueryJob(workerId, leaseSeconds, providers, queryScope) };
  const wechatpay = createWechatpayPaymentCandidate(repository, repositories.wechatpay.payments, wx, maintenance);
  const alipay = createAlipayPaymentCandidate(repository, repositories.alipay.payments, ali, maintenance);
  const payments = Object.freeze({ wechatpay, alipay });
  const refunds = Object.freeze({
    wechatpay: createWechatpayRefundCandidate({ ...repositories.wechatpay.refunds, platform: repositories.platform }, { ...wx, notifyUrl: wx.refundNotifyUrl }),
    alipay: createAlipayRefundCandidate({ ...repositories.alipay.refunds, platform: repositories.platform }, ali),
  });
  const queries = { wechatpay: createWechatpayQueryClient(wx), alipay: createAlipayQueryClient(ali) };
  const notifications = { wechatpay: createWechatpayPaymentFactVerifier(wx), alipay: createAlipayPaymentNotificationVerifier(ali) };
  const gateway: PaymentGateway = Object.freeze({ configured: true, state: Object.freeze({ configured: true, providers: Object.freeze(["wechatpay", "alipay"]) }),
    supports: (provider: string) => provider === "wechatpay" || provider === "alipay",
    async createIntent() { throw paymentError("创建必须绑定原账号和请求", 503, "PHYSICAL_COMMERCE_OWNED_CREATION_REQUIRED"); },
    queryPayment: (request: Parameters<PaymentGateway["queryPayment"]>[0]) => queries[physicalPaymentProvider(request.provider)].queryPayment(request),
    async verifyWebhook(request: Parameters<PaymentGateway["verifyWebhook"]>[0]) { return notifications[physicalPaymentProvider(request.provider)].verifyWebhook(request); },
  });
  const base = createPaymentService(repository, gateway, maintenance);
  const capture = (principal: IdentityPrincipal) => Object.freeze({ ...principal, accountId: requirePaymentUuid(principal.accountId, "账号") });
  async function original(principal: IdentityPrincipal, orderId: unknown, key: unknown) {
    const attempt = await base.intentByIdempotencyKey(principal, orderId, key);
    physicalPaymentProvider(attempt.provider);
    return attempt;
  }
  const service = Object.freeze({ ...base,
    async createIntent(principalInput: IdentityPrincipal, orderId: unknown, body: unknown, key: unknown) {
      const principal = capture(principalInput), input = normalizePaymentIntent(body), provider = physicalPaymentProvider(input.provider);
      // The existing atomic reservation owns races, original key, provider and amount bindings.
      return payments[provider].service.createIntent(principal, orderId, input, key);
    },
    async intentByIdempotencyKey(principal: IdentityPrincipal, orderId: unknown, key: unknown) { return original(capture(principal), orderId, key); },
    async refresh(principalInput: IdentityPrincipal, orderId: unknown) {
      const principal = capture(principalInput);
      try { return await base.refresh(principal, orderId); }
      catch (error) {
        if (error instanceof Error && "code" in error && error.code === "PAYMENT_QUERY_TARGET_NOT_FOUND") {
          const authority = await base.authority(principal, orderId);
          if (["paid", "refunding", "refunded"].includes(authority.order.paymentStatus)) {
            const collected = authority.attempts.filter(attempt => ["succeeded", "partially_refunded", "refunded"].includes(attempt.status));
            if (collected.length !== 1 || authority.hasMoreAttempts) throw paymentError("原收款记录不明确", 409, "PHYSICAL_COMMERCE_PAYMENT_AMBIGUOUS");
            physicalPaymentProvider(collected[0]!.provider);
            return authority;
          }
        }
        throw error;
      }
    },
  });
  const actions = Object.freeze({ async read(principalInput: IdentityPrincipal, orderId: unknown, key: unknown, expectedProvider?: PhysicalPaymentProvider) {
    const principal = capture(principalInput), attempt = await original(principal, orderId, key), provider = physicalPaymentProvider(attempt.provider);
    if (expectedProvider !== undefined && expectedProvider !== provider) throw paymentError("请求渠道与原支付不一致", 409, "PHYSICAL_COMMERCE_PROVIDER_MISMATCH");
    return payments[provider].actions.read(principal, orderId, key);
  } });
  const refundAdmin = Object.freeze({
    async provider(principalInput: IdentityPrincipal, kind: "after_sale" | "refund", id: string) {
      const principal = capture(principalInput); requirePlatformAdmin(principal);
      await createRefundFinanceAuthorizer(repositories.platform)(principal, "read");
      return physicalPaymentProvider(await repositories.refundRouting.resolve(principal.accountId, kind, requirePaymentUuid(id)));
    },
  });
  return Object.freeze({ service, actions, payments, refunds, refundAdmin });
}
export type PhysicalCommerceCandidate = NonNullable<ReturnType<typeof createPhysicalCommerceCandidate>>;
