// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { WechatpayRefundCommandRepository, WechatpayRefundCheckpoint } from "../../server/context/wechatpay-refund-command.ts";
import { createWechatpayRefundCommandService } from "../../server/orchestration/wechatpay-refund-command-service.ts";
import { createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

function setup() {
  const f = createWechatpayQueryFixture(), refundId = randomUUID(), paymentId = randomUUID();
  const fetcher = vi.fn(async () => { throw new Error("Synthetic transport unavailable"); });
  const options = { ...f.options, notifyUrl: "https://merchant.example.test/refunds", timeoutMs: 5000, fetcher };
  const checkpoint: WechatpayRefundCheckpoint = { dispatched: false, observation: null, revision: 0,
    prepared: { version: 1, refundId, paymentFactId: randomUUID(), fingerprint: "a".repeat(64),
      policy: { merchantId: options.merchantId, notifyUrl: options.notifyUrl, reason: "Synthetic refund" },
      request: { localRefundId: refundId, localPaymentId: paymentId, orderId: randomUUID(), providerPaymentId: createWechatpayPaymentReference(options.merchantId, paymentId).providerPaymentId,
        transactionId: "420000000000000001", totalMinor: 10000, refundMinor: 5000, currency: "CNY" } } };
  const store = { prepare: vi.fn<WechatpayRefundCommandRepository["prepare"]>(async () => checkpoint),
    claim: vi.fn<WechatpayRefundCommandRepository["claim"]>(async () => ({ claimed: true, checkpoint: { ...checkpoint, dispatched: true } })),
    save: vi.fn<WechatpayRefundCommandRepository["save"]>(async () => checkpoint) };
  return { refundId, fetcher, options, checkpoint, store, service: createWechatpayRefundCommandService(store, options, "Synthetic refund") };
}
it("does no work at construction or when stopped before preparation", async () => {
  const s = setup(); expect(s.store.prepare).not.toHaveBeenCalled(); await expect(s.service.run(s.refundId, AbortSignal.abort())).rejects.toThrow();
  expect(s.store.prepare).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("validates the refund reason before persisting preparation or consuming the dispatch marker", () => {
  const s = setup(); expect(() => createWechatpayRefundCommandService(s.store, s.options, "中".repeat(27))).toThrow();
  expect(s.store.prepare).not.toHaveBeenCalled(); expect(s.store.claim).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("stops after a committed claim without dispatching, leaving recovery to the original query", async () => {
  const s = setup(), abort = new AbortController(); s.store.claim.mockImplementation(async () => { abort.abort(); return { claimed: true, checkpoint: { ...s.checkpoint, dispatched: true } }; });
  await expect(s.service.run(s.refundId, abort.signal)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_COMMAND_STOPPED" }); expect(s.fetcher).not.toHaveBeenCalled();
});
it("propagates preparation uncertainty without claiming or contacting the channel", async () => {
  const s = setup(); s.store.prepare.mockRejectedValue(new Error("Synthetic DB unavailable")); await expect(s.service.run(s.refundId)).rejects.toThrow("Synthetic DB unavailable");
  expect(s.store.claim).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
