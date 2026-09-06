import type { WechatpayRefundCommandRepository } from "../context/wechatpay-refund-command.ts";
import { createWechatpayRefundClient, createWechatpayRefundSigner, validateWechatpayRefundReason, type WechatpayRefundClientOptions } from "../integrations/wechatpay-refund.ts";

/** Internal candidate runner for an already authorized, persisted refund. No scheduler, public route or terminal business writes. */
export function createWechatpayRefundCommandService(repository: WechatpayRefundCommandRepository, options: WechatpayRefundClientOptions, reason: string) {
  const client = createWechatpayRefundClient(options), signer = createWechatpayRefundSigner(options);
  const policy = Object.freeze({ merchantId: options.merchantId, notifyUrl: options.notifyUrl, reason: validateWechatpayRefundReason(reason) });
  return Object.freeze({
    async run(refundId: string, signal?: AbortSignal) {
      const check = () => { if (signal?.aborted) throw Object.assign(new Error("退款候选执行已停止"), { code: "WECHATPAY_REFUND_COMMAND_STOPPED", retryable: false }); };
      check();
      const prepared = await repository.prepare(refundId, policy); check();
      // Validate the exact saved request and reason before consuming the permanent one-shot dispatch marker.
      signer.prepareRefund(prepared.prepared.request, policy.reason);
      const claimed = await repository.claim(prepared.prepared); check();
      if (claimed.claimed) {
        const receipt = await client.requestRefund(prepared.prepared.request, policy.reason, signal);
        return repository.save(prepared.prepared, "accepted", receipt.observation);
      }
      const known = claimed.checkpoint.observation;
      const receipt = await client.queryRefund({ ...prepared.prepared.request, ...(known ? { expectedRefundId: known.providerRefundId } : {}) }, signal);
      return repository.save(prepared.prepared, "observed", receipt.observation);
    },
  });
}
