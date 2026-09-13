import { createHash } from "node:crypto";
import { captureAlipaySigning } from "../integrations/alipay-signing.ts";
import type { ProviderIntentRequest } from "../context/payment.ts";
import type { AlipayOrderRepository, AlipayOrderScope } from "../context/alipay-order.ts";
import { captureAlipayIntent, captureAlipayMerchant, createAlipayAppOrderPreparer, type AlipayAppOrderOptions } from "../integrations/alipay-app-order.ts";

/** Internal service. A future authenticated facade must rebuild the request from the owned original key. */
export function createAlipayOrderService(repository: AlipayOrderRepository, options: AlipayAppOrderOptions) {
  const merchant = captureAlipayMerchant(options), { notifyUrl, appPrivateKeyPem, signingProvider } = options;
  const captured = Object.freeze({ ...merchant, notifyUrl, appPrivateKeyPem, signingProvider });
  createAlipayAppOrderPreparer(captured); // Validate configuration before any repository access.
  const keyHash = captureAlipaySigning(captured).publicKeySha256;
  function scope(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string): AlipayOrderScope {
    const request = captureAlipayIntent(input);
    const contextHash = createHash("sha256").update(JSON.stringify(["alipay_order_v1", merchant.appId, merchant.sellerId, merchant.keyMode, notifyUrl, keyHash, subject])).digest("hex");
    return Object.freeze({ userId, fingerprint, merchant, request, contextHash });
  }
  return Object.freeze({
    prepare(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string) {
      const capturedScope = scope(userId, fingerprint, input, subject);
      // Bounded remote signing occurs under the payment/order locks, using the database clock.
      return repository.prepare(capturedScope, at => createAlipayAppOrderPreparer({ ...captured, now: () => at }).prepareIntent(capturedScope.request, subject));
    },
    recover(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string) {
      return repository.recover(scope(userId, fingerprint, input, subject));
    },
  });
}
