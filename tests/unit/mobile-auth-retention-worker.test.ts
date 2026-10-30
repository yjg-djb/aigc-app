// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMobileAuthRetentionWorker } from "../../server/orchestration/mobile-auth-retention-worker.ts";
import { MOBILE_AUTH_RETENTION, type MobileAuthRetentionResult } from "../../server/storage/postgres/mobile-auth-retention.ts";

const completed: MobileAuthRetentionResult = { acquired: true, challenges: 2, smsReservations: 3, loginReservations: 4, batchLimitReached: false };
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
describe("mobile authentication retention lifecycle", () => {
  afterEach(() => vi.useRealTimers());
  it("runs without HTTP traffic, starts once and repeats only after completion", async () => {
    vi.useFakeTimers();
    const prune = vi.fn().mockResolvedValue(completed), report = vi.fn();
    const worker = createMobileAuthRetentionWorker({ prune, report });
    expect(prune).not.toHaveBeenCalled();
    worker.start(); worker.start(); await flush();
    expect(prune).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith({ code: "MOBILE_AUTH_RETENTION_COMPLETED", counts: completed });
    await vi.advanceTimersByTimeAsync(MOBILE_AUTH_RETENTION.intervalMs);
    expect(prune).toHaveBeenCalledTimes(2);
    await worker.stop(); await vi.advanceTimersByTimeAsync(5 * MOBILE_AUTH_RETENTION.intervalMs);
    expect(prune).toHaveBeenCalledTimes(2);
    worker.start(); await flush(); expect(prune).toHaveBeenCalledTimes(2);
  });
  it("never overlaps slow passes and shutdown waits for the transaction", async () => {
    vi.useFakeTimers();
    let finish!: (result: MobileAuthRetentionResult) => void;
    const prune = vi.fn(() => new Promise<MobileAuthRetentionResult>(resolve => { finish = resolve; }));
    const worker = createMobileAuthRetentionWorker({ prune, report: vi.fn() });
    worker.start(); await flush(); await vi.advanceTimersByTimeAsync(600_000);
    expect(prune).toHaveBeenCalledTimes(1);
    let stopped = false; const closing = worker.stop().then(() => { stopped = true; });
    await flush(); expect(stopped).toBe(false);
    finish(completed); await closing;
    expect(worker.snapshot()).toMatchObject({ stopped: true, running: false, lastResult: "completed" });
    await vi.advanceTimersByTimeAsync(600_000); expect(prune).toHaveBeenCalledTimes(1);
  });
  it("reports a sanitized failure and waits a full interval before retrying", async () => {
    vi.useFakeTimers();
    const prune = vi.fn().mockRejectedValueOnce(new Error("private-db-password-and-phone")).mockResolvedValue(completed), report = vi.fn();
    const worker = createMobileAuthRetentionWorker({ prune, report });
    worker.start(); await flush();
    expect(worker.snapshot()).toMatchObject({ lastResult: "failed", lastCompletedAt: null });
    expect(report.mock.calls).toEqual([[{ code: "MOBILE_AUTH_RETENTION_FAILED" }]]);
    await vi.advanceTimersByTimeAsync(MOBILE_AUTH_RETENTION.intervalMs - 1); expect(prune).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1); expect(prune).toHaveBeenCalledTimes(2);
    expect(worker.snapshot().lastResult).toBe("completed"); await worker.stop();
  });
  it("does not claim deletion success when another API owns the cleanup lock", async () => {
    vi.useFakeTimers();
    const report = vi.fn();
    const worker = createMobileAuthRetentionWorker({ prune: async () => ({ ...completed, acquired: false, challenges: 0, smsReservations: 0, loginReservations: 0 }), report });
    worker.start(); await flush();
    expect(worker.snapshot()).toMatchObject({ lastResult: "busy-elsewhere", lastCompletedAt: null });
    expect(report).not.toHaveBeenCalled(); await worker.stop();
  });
});
