import type { PaymentRepository } from "../context/payment.ts";
import { createAlipayQueryClient, type AlipayQueryClientOptions } from "../integrations/alipay-order-query-http.ts";
import { createPaymentQueryScheduler, type PaymentQueryGateway } from "./payment-query-scheduler.ts";

/** Runs one already persisted Alipay query job when explicitly called. No timer or bootstrap registration. */
export function createAlipayQueryScheduler(repository: PaymentRepository, options: AlipayQueryClientOptions) {
  const client = createAlipayQueryClient(options);
  const gateway: PaymentQueryGateway = Object.freeze({ configured: true, state: Object.freeze({ configured: true, providers: Object.freeze(["alipay"]) }),
    supports: (provider: string) => provider === "alipay", queryPayment: client.queryPayment });
  // configured describes this private read-only dependency, not payment creation or merchant acceptance.
  return createPaymentQueryScheduler(repository, gateway);
}
