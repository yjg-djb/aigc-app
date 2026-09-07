// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { AlipayRefundCommandRepository, AlipayRefundCheckpoint } from "../../server/context/alipay-refund-command.ts";
import { createAlipayRefundCommandService } from "../../server/orchestration/alipay-refund-command-service.ts";
import { alipayReference } from "../../server/integrations/alipay-app-order.ts";
import { alipayRefundCommandFixture } from "../fixtures/alipay-refund-command.ts";

function setup() {
  const refundId = randomUUID(), paymentId = randomUUID(), f = alipayRefundCommandFixture(refundId, paymentId.replaceAll("-", ""));
  const fetcher = vi.fn(async () => { throw new Error("Synthetic transport unavailable"); });
  const options = { ...f.options, notifyUrl: "https://merchant.example.test/refunds", timeoutMs: 5000, fetcher };
  const checkpoint: AlipayRefundCheckpoint = { dispatched: false, observation: null, revision: 0,
    prepared: { version: 1, refundId, paymentFactId: randomUUID(), fingerprint: "a".repeat(64),
      policy: f.policy,
      request: { localRefundId: refundId, localPaymentId: paymentId, orderId: randomUUID(), providerPaymentId: alipayReference(options, paymentId).providerPaymentId,
        transactionId: "420000000000000001", totalMinor: 10000, refundMinor: 5000, currency: "CNY" } } };
  const store = { prepare: vi.fn<AlipayRefundCommandRepository["prepare"]>(async () => checkpoint),
    claim: vi.fn<AlipayRefundCommandRepository["claim"]>(async () => ({ claimed: true, checkpoint: { ...checkpoint, dispatched: true } })),
    save: vi.fn<AlipayRefundCommandRepository["save"]>(async () => checkpoint) };
  return { refundId, fetcher, options, checkpoint, store, service: createAlipayRefundCommandService(store, options, "Synthetic refund") };
}
it("does no work at construction or when stopped before preparation", async () => {
  const s = setup(); expect(s.store.prepare).not.toHaveBeenCalled(); await expect(s.service.run(s.refundId, AbortSignal.abort())).rejects.toThrow();
  expect(s.store.prepare).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("validates the refund reason before persisting preparation or consuming the dispatch marker", () => {
  const s = setup(); expect(() => createAlipayRefundCommandService(s.store, s.options, "中".repeat(86))).toThrow();
  expect(s.store.prepare).not.toHaveBeenCalled(); expect(s.store.claim).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("stops after a committed claim without dispatching, leaving recovery to the original query", async () => {
  const s = setup(), abort = new AbortController(); s.store.claim.mockImplementation(async () => { abort.abort(); return { claimed: true, checkpoint: { ...s.checkpoint, dispatched: true } }; });
  await expect(s.service.run(s.refundId, abort.signal)).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_STOPPED" }); expect(s.fetcher).not.toHaveBeenCalled();
});
it("propagates preparation uncertainty without claiming or contacting the channel", async () => {
  const s = setup(); s.store.prepare.mockRejectedValue(new Error("Synthetic DB unavailable")); await expect(s.service.run(s.refundId)).rejects.toThrow("Synthetic DB unavailable");
  expect(s.store.claim).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("does not contact the channel when the durable claim cannot be confirmed", async () => {
  const s = setup(); s.store.claim.mockRejectedValue(new Error("Synthetic claim uncertainty"));
  await expect(s.service.run(s.refundId)).rejects.toThrow("Synthetic claim uncertainty"); expect(s.fetcher).not.toHaveBeenCalled();
});
it("validates the saved request before consuming its dispatch claim", async () => {
  const s = setup(); s.store.prepare.mockResolvedValue({ ...s.checkpoint, prepared: { ...s.checkpoint.prepared, request: { ...s.checkpoint.prepared.request, refundMinor: 10001 } } });
  await expect(s.service.run(s.refundId)).rejects.toThrow(); expect(s.store.claim).not.toHaveBeenCalled(); expect(s.fetcher).not.toHaveBeenCalled();
});
it("stops after preparation without consuming the durable claim", async () => {
  const s = setup(), controller = new AbortController(); s.store.prepare.mockImplementation(async () => { controller.abort(); return s.checkpoint; });
  await expect(s.service.run(s.refundId, controller.signal)).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_STOPPED" }); expect(s.store.claim).not.toHaveBeenCalled();
});
it("preserves captured configuration while preparation is pending", async () => {
  const s = setup(); s.options.appId = "2021000000000002";
  await expect(s.service.run(s.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_OUTCOME_UNKNOWN" });
  expect(s.store.prepare.mock.calls[0]![1].appId).toBe(s.checkpoint.prepared.policy.appId);
});
it("a lost create response triggers no automatic resend or synthetic saved success", async () => {
  const s = setup(); await expect(s.service.run(s.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_OUTCOME_UNKNOWN" });
  expect(s.fetcher).toHaveBeenCalledTimes(1); expect(s.store.save).not.toHaveBeenCalled();
});
it("an existing claim selects original query even when no response was saved", async () => {
  const s = setup(); s.store.claim.mockResolvedValue({ claimed: false, checkpoint: { ...s.checkpoint, dispatched: true } });
  await expect(s.service.run(s.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_QUERY_UNCONFIRMED" });
  expect(s.fetcher).toHaveBeenCalledTimes(1); expect(s.store.save).not.toHaveBeenCalled();
});
