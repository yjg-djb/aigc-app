import { MOBILE_AUTH_RETENTION, type MobileAuthRetentionResult } from "../storage/postgres/mobile-auth-retention.ts";

export type MobileAuthRetentionEvent =
  | { code: "MOBILE_AUTH_RETENTION_COMPLETED"; counts: MobileAuthRetentionResult }
  | { code: "MOBILE_AUTH_RETENTION_FAILED" };

/** Owned by the API lifecycle. No request needs to arrive for cleanup to run. */
export function createMobileAuthRetentionWorker(options: {
  prune: () => Promise<MobileAuthRetentionResult>;
  report: (event: MobileAuthRetentionEvent) => void;
}) {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let started = false, stopped = false;
  let lastResult: "not-run" | "completed" | "busy-elsewhere" | "failed" = "not-run";
  let lastCompletedAt: string | null = null;
  function emit(event: MobileAuthRetentionEvent) {
    try { options.report(event); }
    catch { process.emitWarning("Mobile authentication retention reporting failed", { code: "MOBILE_AUTH_RETENTION_REPORT_FAILED" }); }
  }
  function tick() {
    if (stopped || running) return;
    running = Promise.resolve().then(options.prune).then(result => {
      lastResult = result.acquired ? "completed" : "busy-elsewhere";
      if (result.acquired) {
        lastCompletedAt = new Date().toISOString();
        emit({ code: "MOBILE_AUTH_RETENTION_COMPLETED", counts: result });
      }
    }, () => {
      // Deliberately discard driver errors: they can contain SQL, parameters or credentials.
      lastResult = "failed";
      emit({ code: "MOBILE_AUTH_RETENTION_FAILED" });
    }).finally(() => {
      running = null;
      if (!stopped) {
        timer = setTimeout(tick, MOBILE_AUTH_RETENTION.intervalMs);
        (timer as unknown as { unref?: () => void }).unref?.();
      }
    });
  }
  return Object.freeze({
    start() { if (!started && !stopped) { started = true; tick(); } },
    async stop() {
      stopped = true;
      if (timer) { clearTimeout(timer); timer = null; }
      await running;
    },
    snapshot: () => ({ started, stopped, running: Boolean(running), lastResult, lastCompletedAt }),
  });
}
