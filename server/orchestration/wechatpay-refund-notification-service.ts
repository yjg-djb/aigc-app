import type { ProviderWebhookRequest } from "../context/payment.ts";
import type { WechatpayRefundNotificationRepository } from "../context/wechatpay-refund-notification.ts";
import type { WechatpayRefundProjection } from "../context/wechatpay-refund-business.ts";
import { createWechatpayRefundNotificationVerifier, type WechatpayRefundNotificationOptions } from "../integrations/wechatpay-refund-notification.ts";

/** Explicit candidate only: durable receive/ack and separately invoked bounded recovery. No timer or network in receive. */
export function createWechatpayRefundNotificationService(repository: WechatpayRefundNotificationRepository,
  business: { reconcile(refundId: string, signal?: AbortSignal): Promise<WechatpayRefundProjection> }, options: WechatpayRefundNotificationOptions) {
  const verifier = createWechatpayRefundNotificationVerifier(options), merchantId = options.merchantId;
  return Object.freeze({
    receive(input: ProviderWebhookRequest) { return repository.record(verifier.verify(input)); },
    async recoverPending(limit = 10, signal?: AbortSignal) {
      const ids = await repository.pending(merchantId, limit), results: WechatpayRefundProjection[] = [];
      for (const id of ids) results.push(await business.reconcile(id, signal));
      return results;
    },
  });
}
