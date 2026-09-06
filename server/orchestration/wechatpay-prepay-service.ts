import { createHash } from "node:crypto";
import { paymentError, type ProviderIntentRequest } from "../context/payment.ts";
import type { WechatpayPrepayRecovery, WechatpayPrepayRepository } from "../context/wechatpay-prepay.ts";
import { createWechatpayAppOrderExchange, type WechatpayAppOrderExchangeOptions } from "../integrations/wechatpay-app-order-exchange.ts";

function result(recovery: WechatpayPrepayRecovery) {
  return recovery.receiptUsable && recovery.journal.receipt
    ? { status: "receipt_saved" as const, receipt: recovery.journal.receipt }
    : { status: "reconciliation_required" as const, receipt: null };
}

/** Explicit candidate composition, without gateway/bootstrap registration or SDK action generation.
 * A durable dispatch claim is never reclaimed for another POST, even after a crash before sending. */
export function createWechatpayPrepayService(repository: WechatpayPrepayRepository, options: WechatpayAppOrderExchangeOptions) {
  const exchange = createWechatpayAppOrderExchange(options);
  const context = [options.merchantId, options.appId, options.notifyUrl], merchantId = options.merchantId;
  return Object.freeze({
    async create(userId: string, fingerprint: string, input: ProviderIntentRequest, description: string) {
      const request = Object.freeze({ ...input });
      const scope = Object.freeze({ userId, fingerprint, request, merchantId,
        contextHash: createHash("sha256").update(JSON.stringify([...context, description])).digest("hex") });
      const existing = await repository.recover(scope);
      if (existing) return result(existing);
      const handle = exchange.prepareExchange(request, description);
      const claim = await repository.begin(scope, handle.command);
      if (!claim.claimed) return result(claim.recovery);
      try {
        const receipt = await handle.execute();
        return result(await repository.save(scope, claim.recovery.journal.token, receipt));
      } catch {
        // Includes uncertain persistence: the committed claim/reference/job survive every failure.
        // The next invocation reads the journal; it never issues a second POST.
        throw paymentError("微信下单结果需按原支付引用核查", 502, "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", true);
      }
    },
  });
}
