// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, expect, it, vi } from "vitest";

type Notice = { id: string; stale: boolean; status: "pending" | "dead" | "sent" };

function harness(options: { failures?: number; staleHours?: number; disabled?: boolean; startAt?: number } = {}) {
  let now = options.startAt ?? Date.UTC(2026, 10, 14);
  let failures = options.failures ?? 0;
  let retirementWait: Promise<void> | undefined;
  let scheduled: (() => void) | undefined;
  const notices: Notice[] = [
    { id: "old-transaction", stale: true, status: "pending" },
    { id: "fresh-transaction", stale: false, status: "pending" },
  ];
  const sent: string[] = [];
  const commerceRepository = {
    retireStaleNotifications: vi.fn(async () => {
      if (retirementWait) await retirementWait;
      if (failures > 0) { failures--; throw new Error("SYNTHETIC_RETIREMENT_UNAVAILABLE"); }
      let count = 0;
      for (const notice of notices) {
        if (notice.stale && notice.status === "pending") { notice.status = "dead"; count++; }
      }
      return count;
    }),
    dispatchOutbox: vi.fn(async () => {
      let delivered = 0;
      for (const notice of notices) {
        if (notice.status === "pending") { sent.push(notice.id); notice.status = "sent"; delivered++; }
      }
      return { delivered, deadLettered: 0 };
    }),
    expirePendingOrders: vi.fn(async () => 1),
    remindUpcomingReceipts: vi.fn(async () => 1),
    autoConfirmReceipts: vi.fn(async () => 1),
  };
  const contentRepository = { dispatchOutbox: vi.fn(async () => ({ delivered: 1, deadLettered: 0 })) };
  const apiLogger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const setIntervalDouble = vi.fn((callback: () => void) => {
    scheduled = callback;
    return { unref: vi.fn() };
  });
  const dependencies = {
    commerceRepository, contentRepository, apiLogger, remoteAlipay:false,
    process: { pid: 123, env: {
      COMMERCE_MAINTENANCE_INLINE_WORKER: options.disabled ? "false" : "true",
      NOTIFICATION_OUTBOX_MAX_AGE_HOURS: String(options.staleHours ?? 72),
    } },
    Date: { now: () => now }, setInterval: setIntervalDouble,
    resolveOrderAutoReceiptDays: () => 7,
    ORDER_AUTO_RECEIPT_REMINDER_LEAD_DAYS: 2,
  };
  // Execute the real startup worker function with explicit repositories, clock and scheduler.
  // Importing bootstrap would create identity/database resources; no such resources or timers run here.
  const source = readFileSync(resolve(process.cwd(), "server/bootstrap.mjs"), "utf8");
  const begin = source.indexOf("function startCommerceMaintenanceWorker(){");
  const end = source.indexOf("function startRefundCommandWorker()", begin);
  if (begin < 0 || end < begin) throw new Error("COMMERCE_MAINTENANCE_FUNCTION_NOT_FOUND");
  const start = new Function(...Object.keys(dependencies), `
    let commerceMaintenanceBusy = false, commerceMaintenanceTimer = null;
    ${source.slice(begin, end)}
    return startCommerceMaintenanceWorker;
  `)(...Object.values(dependencies)) as () => void;
  return {
    start, notices, sent, commerceRepository, contentRepository, apiLogger, setIntervalDouble,
    failNext: (count = 1) => { failures = count; },
    holdRetirement: (wait: Promise<void>) => { retirementWait = wait; },
    settle: () => nextTurn(),
    tick: async (advanceMs = 2_000) => {
      now += advanceMs;
      if (!scheduled) throw new Error("WORKER_NOT_SCHEDULED");
      scheduled();
      await nextTurn();
    },
  };
}

describe("commerce maintenance stale notification delivery barrier", () => {
  it("blocks transaction delivery on the first cleanup failure without blocking other maintenance", async () => {
    const h = harness({ failures: 1 });
    h.start();
    await h.settle();
    expect(h.sent).toEqual([]);
    expect(h.commerceRepository.dispatchOutbox).not.toHaveBeenCalled();
    expect(h.contentRepository.dispatchOutbox).toHaveBeenCalledTimes(1);
    expect(h.commerceRepository.expirePendingOrders).toHaveBeenCalledTimes(1);
    expect(h.commerceRepository.remindUpcomingReceipts).toHaveBeenCalledWith(100, 7, 2);
    expect(h.commerceRepository.autoConfirmReceipts).toHaveBeenCalledWith(100, 7);
    expect(h.apiLogger.warn).toHaveBeenCalledWith("notification_outbox_stale_retirement_failed", {
      workerId: "commerce-maintenance-123", error: expect.any(Error),
    });
  });

  it("retries every tick after failures and only sends fresh notices once cleanup succeeds", async () => {
    const h = harness({ failures: 2 });
    h.start();
    await h.settle();
    await h.tick();
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(2);
    expect(h.sent).toEqual([]);
    await h.tick();
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(3);
    expect(h.sent).toEqual(["fresh-transaction"]);
    expect(h.notices.find(notice => notice.id === "old-transaction")?.status).toBe("dead");
    await h.tick();
    expect(h.sent).toEqual(["fresh-transaction"]);
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(3);
  });

  it("re-establishes the delivery barrier when a later periodic cleanup fails", async () => {
    const h = harness();
    h.start();
    await h.settle();
    h.notices.push({ id: "later-stale", stale: true, status: "pending" });
    h.notices.push({ id: "later-fresh", stale: false, status: "pending" });
    h.failNext(2);
    await h.tick(300_000);
    await h.tick();
    expect(h.sent).toEqual(["fresh-transaction"]);
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(3);
    await h.tick();
    expect(h.sent).toEqual(["fresh-transaction", "later-fresh"]);
    expect(h.notices.find(notice => notice.id === "later-stale")?.status).toBe("dead");
  });

  it("does not overlap cleanup or dispatch while a cleanup call is still pending", async () => {
    let release!: () => void;
    const wait = new Promise<void>(resolveWait => { release = resolveWait; });
    const h = harness();
    h.holdRetirement(wait);
    h.start();
    await h.tick();
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(1);
    expect(h.sent).toEqual([]);
    release();
    await h.settle();
    await h.tick();
    expect(h.sent).toEqual(["fresh-transaction"]);
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(1);
  });

  it("checks cleanup before the initial dispatch even when the clock starts at zero", async () => {
    const h = harness({ startAt: 0 });
    h.start();
    await h.settle();
    expect(h.commerceRepository.retireStaleNotifications).toHaveBeenCalledTimes(1);
    expect(h.sent).toEqual(["fresh-transaction"]);
  });

  it("preserves the explicitly disabled stale rule", async () => {
    const h = harness({ staleHours: 0 });
    h.start();
    await h.settle();
    expect(h.commerceRepository.retireStaleNotifications).not.toHaveBeenCalled();
    expect(h.sent).toEqual(["old-transaction", "fresh-transaction"]);
  });

  it("does not start work when the maintenance worker is disabled", async () => {
    const h = harness({ disabled: true });
    h.start();
    await h.settle();
    expect(h.setIntervalDouble).not.toHaveBeenCalled();
    expect(h.commerceRepository.retireStaleNotifications).not.toHaveBeenCalled();
    expect(h.commerceRepository.dispatchOutbox).not.toHaveBeenCalled();
  });
});
