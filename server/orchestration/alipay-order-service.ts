import { createHash, createPublicKey } from "node:crypto";
import type { ProviderIntentRequest } from "../context/payment.ts";
import type { AlipayOrderRepository, AlipayOrderScope } from "../context/alipay-order.ts";
import { captureAlipayIntent, captureAlipayMerchant, createAlipayAppOrderSigner, type AlipayAppOrderOptions } from "../integrations/alipay-app-order.ts";

/** Internal service. A future authenticated facade must rebuild the request from the owned original key. */
export function createAlipayOrderService(repository: AlipayOrderRepository, options: AlipayAppOrderOptions) {
  const merchant = captureAlipayMerchant(options), { notifyUrl, appPrivateKeyPem } = options;
  const captured = Object.freeze({ ...merchant, notifyUrl, appPrivateKeyPem });
  createAlipayAppOrderSigner(captured); // Validate configuration before any repository access.
  const keyHash = createHash("sha256").update(createPublicKey(appPrivateKeyPem).export({ type: "spki", format: "der" })).digest("hex");
  function scope(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string): AlipayOrderScope {
    const request = captureAlipayIntent(input);
    const contextHash = createHash("sha256").update(JSON.stringify(["alipay_order_v1", merchant.appId, merchant.sellerId, merchant.keyMode, notifyUrl, keyHash, subject])).digest("hex");
    return Object.freeze({ userId, fingerprint, merchant, request, contextHash });
  }
  return Object.freeze({
    prepare(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string) {
      const capturedScope = scope(userId, fingerprint, input, subject);
      // Signing is synchronous and occurs once under the payment/order locks, using the database clock.
      return repository.prepare(capturedScope, at => createAlipayAppOrderSigner({ ...captured, now: () => at }).prepareIntent(capturedScope.request, subject));
    },
    recover(userId: string, fingerprint: string, input: ProviderIntentRequest, subject: string) {
      return repository.recover(scope(userId, fingerprint, input, subject));
    },
  });
}
