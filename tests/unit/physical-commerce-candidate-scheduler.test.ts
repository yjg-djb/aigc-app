// @vitest-environment node
import { expect, it, vi } from "vitest";
import { createPhysicalCommerceCandidateScheduler } from "../../server/orchestration/physical-commerce-candidate-scheduler.ts";

function setup() {
  const wxPayment = vi.fn(async () => ({ claimed: false })), aliPayment = vi.fn(async () => ({ claimed: false }));
  const wxRefund = vi.fn<(signal?: AbortSignal) => Promise<{ status: string }>>(async () => ({ status: "idle" })), aliRefund = vi.fn<(signal?: AbortSignal) => Promise<{ status: string }>>(async () => ({ status: "idle" }));
  const candidate = { payments: { wechatpay: { scheduler: { processNext: wxPayment } }, alipay: { scheduler: { processNext: aliPayment } } }, refunds: { wechatpay: { scheduler: { runOnce: wxRefund } }, alipay: { scheduler: { runOnce: aliRefund } } } };
  // Scheduler only consumes the four bounded worker capabilities.
  const scheduler = createPhysicalCommerceCandidateScheduler(candidate, { workerId: "synthetic-d", pollMs: 100 })!;
  return { scheduler, wxPayment, aliPayment, wxRefund, aliRefund };
}
it("disabled scheduler does not inspect worker policy", () => { expect(createPhysicalCommerceCandidateScheduler(null, { workerId: "" })).toBeNull(); });
it("an Alipay-only runtime schedules exactly its collection and refund lanes", async () => {
  const payment = vi.fn(async () => null), refund = vi.fn(async () => null);
  const scheduler = createPhysicalCommerceCandidateScheduler({ payments: { alipay: { scheduler: { processNext: payment } } }, refunds: { alipay: { scheduler: { runOnce: refund } } } }, { workerId: "alipay-only" })!;
  expect((await scheduler.runOnce()).results.map(item => item.lane)).toEqual(["alipay.payment", "alipay.refund"]);
  expect(payment).toHaveBeenCalledTimes(1); expect(refund).toHaveBeenCalledTimes(1); expect(scheduler.state.lastCycleAt).toBeTypeOf("number");
});
it("missing collection/refund pairs never masquerade as a configured worker", () => {
  expect(() => createPhysicalCommerceCandidateScheduler({ payments: {}, refunds: {} }, { workerId: "empty" })).toThrowError(expect.objectContaining({ code: "PHYSICAL_COMMERCE_WORK_PAIR_REQUIRED" }));
  expect(() => createPhysicalCommerceCandidateScheduler({ payments: { alipay: { scheduler: { processNext: async () => null } } }, refunds: {} }, { workerId: "partial" })).toThrow();
});
it("automatically expires orders in a bounded batch and drains expiry on stop", async () => {
  let release!: (count: number) => void;
  const expirePendingOrders = vi.fn(() => new Promise<number>(resolve => { release = resolve; }));
  const payment = vi.fn(async () => null), refund = vi.fn(async () => null);
  const scheduler = createPhysicalCommerceCandidateScheduler({ orders: { expirePendingOrders },
    payments: { alipay: { scheduler: { processNext: payment } } },
    refunds: { alipay: { scheduler: { runOnce: refund } } } }, { workerId: "expiry-contract" })!;
  const running = scheduler.start();
  expect(expirePendingOrders).toHaveBeenCalledWith(100);
  const stopped = scheduler.stop();
  expect(scheduler.state.stopping).toBe(true);
  expect(() => scheduler.start()).toThrow();
  release(3); await stopped; await running;
  expect(scheduler.state.lastCycle?.results).toContainEqual({ lane: "orders.expiry", status: "fulfilled", value: 3 });
  expect(expirePendingOrders).toHaveBeenCalledTimes(1);
});
it("expiry failures are visible without blocking payment and refund workers", async () => {
  const scheduler = createPhysicalCommerceCandidateScheduler({ orders: { async expirePendingOrders() { throw Error("private SQL"); } },
    payments: { alipay: { scheduler: { processNext: async () => null } } },
    refunds: { alipay: { scheduler: { runOnce: async () => null } } } }, { workerId: "expiry-failure" })!;
  const result = await scheduler.runOnce();
  expect(result.results.map(row => row.status)).toEqual(["fulfilled", "fulfilled", "rejected"]);
  expect(JSON.stringify(result)).not.toContain("private SQL");
});
it("a failed claim does not prevent other collection and refund work, and errors stay redacted", async () => {
  const s = setup(); s.wxPayment.mockRejectedValue(new Error("synthetic private diagnostic"));
  const result = await s.scheduler.runOnce();
  expect(result.results.map(item => item.status)).toEqual(["rejected", "fulfilled", "fulfilled", "fulfilled"]);
  expect(JSON.stringify(result)).not.toContain("private diagnostic");
  for (const fn of [s.wxPayment, s.aliPayment, s.wxRefund, s.aliRefund]) expect(fn).toHaveBeenCalledTimes(1);
});
it("stop drains in-flight work and blocks overlapping start/runOnce until the original lease completes", async () => {
  const s = setup(); let release!: () => void;
  s.wxPayment.mockImplementation(async () => { await new Promise<void>(resolve => { release = resolve; }); return { claimed: false }; });
  const running = s.scheduler.start();
  expect(() => s.scheduler.start()).toThrowError(expect.objectContaining({ code: "PHYSICAL_COMMERCE_SCHEDULER_BUSY" }));
  expect(() => s.scheduler.runOnce()).toThrow();
  const stopped = s.scheduler.stop(); expect(s.scheduler.state).toMatchObject({ mode: "running", stopping: true });
  expect(s.wxRefund.mock.calls[0]![0]!.aborted).toBe(true);
  expect(() => s.scheduler.start()).toThrow();
  release(); await stopped; await running;
  expect(s.scheduler.state.mode).toBe("idle"); expect(s.aliPayment).toHaveBeenCalledTimes(1);
  s.wxPayment.mockResolvedValue({ claimed: false }); await s.scheduler.runOnce(); expect(s.aliPayment).toHaveBeenCalledTimes(2);
});
it("external abort stops polling and a pre-aborted start claims nothing", async () => {
  const s = setup(), controller = new AbortController();
  const running = s.scheduler.start(controller.signal); controller.abort(); await running;
  expect(s.scheduler.state.mode).toBe("idle"); expect(s.wxPayment).toHaveBeenCalledTimes(1);
  expect(() => s.scheduler.start(AbortSignal.abort())).toThrowError(expect.objectContaining({ code: "PHYSICAL_COMMERCE_SCHEDULER_STOPPED" }));
  expect(s.wxPayment).toHaveBeenCalledTimes(1); await s.scheduler.abort();
});
