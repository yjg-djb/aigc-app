import type { PaymentRepository } from "../context/payment.ts";
import { createWechatpayQueryClient, type WechatpayQueryClientOptions } from "../integrations/wechatpay-order-query-http.ts";
import { createPaymentQueryScheduler, type PaymentQueryGateway } from "./payment-query-scheduler.ts";

/** Explicit candidate runner for already persisted WeChat query jobs; no timer or bootstrap registration. */
export function createWechatpayQueryScheduler(repository: PaymentRepository, options: WechatpayQueryClientOptions) {
  const client = createWechatpayQueryClient(options);
  const queryGateway: PaymentQueryGateway = Object.freeze({
    configured: true,
    state: Object.freeze({ configured: true, providers: Object.freeze(["wechatpay"]) }),
    supports: (provider: string) => provider === "wechatpay",
    queryPayment: client.queryPayment,
  });
  // configured here means this private, read-only query dependency, not merchant acceptance or payment creation.
  return createPaymentQueryScheduler(repository, queryGateway);
}
