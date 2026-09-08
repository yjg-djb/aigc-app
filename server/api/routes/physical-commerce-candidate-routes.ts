import { createPaymentRoutes } from "./payment-routes.ts";
import { createAlipayPaymentCandidateRoutes } from "./alipay-payment-candidate-routes.ts";
import { createWechatpayRefundCandidateRoutes } from "./wechatpay-refund-candidate-routes.ts";
import { createAlipayRefundCandidateRoutes } from "./alipay-refund-candidate-routes.ts";
type PaymentDependencies = Parameters<typeof createPaymentRoutes>[0];
type Principal = Awaited<ReturnType<PaymentDependencies["authenticate"]>>;
type Provider = "wechatpay" | "alipay";
type Dependencies = Omit<PaymentDependencies, "service"> & { readonly candidate: {
  readonly service: PaymentDependencies["service"];
  readonly actions: { read(principal: Principal, orderId: unknown, key: unknown, expectedProvider?: Provider): Promise<unknown> };
  readonly refunds: {
    readonly wechatpay: Parameters<typeof createWechatpayRefundCandidateRoutes<Principal>>[0]["candidate"];
    readonly alipay: Parameters<typeof createAlipayRefundCandidateRoutes<Principal>>[0]["candidate"];
  };
  readonly refundAdmin: { provider(principal: Principal, kind: "after_sale" | "refund", id: string): Promise<Provider> };
} | null };
/** Register once instead of chaining two catch-all payment candidate routers. */
export function createPhysicalCommerceCandidateRoutes(dependencies: Dependencies) {
  const { candidate, authenticate, send } = dependencies;
  if (!candidate) return async () => false;
  const payments = createPaymentRoutes({ ...dependencies, service: candidate.service });
  // Use this existing handler only for the exact Alipay notification path (plain durable success).
  const alipayNotification = createAlipayPaymentCandidateRoutes({ ...dependencies, candidate: { service: candidate.service, actions: candidate.actions } });
  const wxRefund = createWechatpayRefundCandidateRoutes({ ...dependencies, candidate: candidate.refunds.wechatpay });
  const aliRefund = createAlipayRefundCandidateRoutes({ ...dependencies, candidate: candidate.refunds.alipay });
  return async (context: Parameters<typeof payments>[0]): Promise<boolean> => {
    const { req, res, url } = context;
    res.setHeader("Cache-Control", "no-store, private"); res.setHeader("Pragma", "no-cache");
    const action = /^\/api\/orders\/([0-9a-f-]{36})\/payment-intents\/by-idempotency\/([0-9a-f-]{36})\/(app-action|wechatpay-app-action|alipay-app-action)$/u.exec(url.pathname);
    if (action && req.method === "GET") {
      const principal = await authenticate(req);
      if (url.search) throw Object.assign(new Error("支付参数读取不接受查询参数"), { statusCode: 400, code: "PAYMENT_ACTION_QUERY_INVALID", expose: true });
      const expected = action[3] === "app-action" ? undefined : action[3] === "wechatpay-app-action" ? "wechatpay" : "alipay";
      send(res, 200, await candidate.actions.read(principal, action[1]!, action[2]!, expected)); return true;
    }
    if (url.pathname === "/api/payments/provider-events/alipay") return alipayNotification(context);
    const prepare = /^\/api\/admin\/after-sales\/([0-9a-f-]{36})\/physical-refund$/u.exec(url.pathname);
    const refund = /^\/api\/admin\/physical-refunds\/([0-9a-f-]{36})(\/recheck)?$/u.exec(url.pathname);
    if ((prepare && req.method === "POST") || (refund && (refund[2] ? req.method === "POST" : req.method === "GET"))) {
      const principal = await authenticate(req);
      const provider = await candidate.refundAdmin.provider(principal, prepare ? "after_sale" : "refund", (prepare ?? refund)![1]!);
      const routed = new URL(url);
      routed.pathname = prepare ? `/api/admin/after-sales/${prepare[1]}/${provider}-refund` : `/api/admin/${provider}-refunds/${refund![1]}${refund![2] ?? ""}`;
      // Reuse strict body/key validation and recheck the captured administrator at the selected service.
      const deps = { ...dependencies, authenticate: async () => principal };
      const handler = provider === "wechatpay"
        ? createWechatpayRefundCandidateRoutes({ ...deps, candidate: candidate.refunds.wechatpay })
        : createAlipayRefundCandidateRoutes({ ...deps, candidate: candidate.refunds.alipay });
      return handler({ ...context, url: routed });
    }
    // Refund paths are already distinct. Each service checks the original collection provider,
    // merchant, amount and idempotency key transactionally; a rejection never tries its peer.
    return await wxRefund(context) || await aliRefund(context) || await payments(context);
  };
}
