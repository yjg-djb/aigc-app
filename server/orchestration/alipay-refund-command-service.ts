import { createHash, createPublicKey } from "node:crypto";
import type { AlipayRefundCommandRepository } from "../context/alipay-refund-command.ts";
import { captureAlipayMerchant } from "../integrations/alipay-app-order.ts";
import { createAlipayRefundSigner, validateAlipayRefundReason } from "../integrations/alipay-refund.ts";
import { createAlipayRefundClient, type AlipayRefundClientOptions } from "../integrations/alipay-refund-http.ts";

/** Explicit internal invocation only; no scheduler, public route or terminal business writes. */
export function createAlipayRefundCommandService(repository: AlipayRefundCommandRepository, options: AlipayRefundClientOptions, reason: string) {
  const client = createAlipayRefundClient(options), signer = createAlipayRefundSigner(options);
  const keyHash = (pem: string) => createHash("sha256").update(createPublicKey(pem).export({ type: "spki", format: "der" })).digest("hex");
  const policy = Object.freeze({ ...captureAlipayMerchant(options), reason: validateAlipayRefundReason(reason),
    signatureKeySha256: keyHash(options.alipayPublicKeyPem), signingKeySha256: keyHash(options.appPrivateKeyPem) });
  return Object.freeze({
    async run(refundId: string, signal?: AbortSignal) {
      const check = () => { if (signal?.aborted) throw Object.assign(new Error("退款候选执行已停止"), { code: "ALIPAY_REFUND_COMMAND_STOPPED", retryable: false }); };
      check();
      const prepared = await repository.prepare(refundId, policy); check();
      signer.prepareRefund(prepared.prepared.request, policy.reason);
      const claimed = await repository.claim(prepared.prepared); check();
      // Both Alipay methods use POST. A permanent claim admits refund once; all recovery invokes the query method.
      const observation = claimed.claimed
        ? await client.requestRefund(prepared.prepared.request, policy.reason, signal)
        : await client.queryRefund(prepared.prepared.request, signal);
      return repository.save(prepared.prepared, claimed.claimed ? "accepted" : "observed", observation);
    },
  });
}
