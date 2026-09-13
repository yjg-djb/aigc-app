import { setTimeout as delay } from "node:timers/promises";
import { normalizePaymentQueryLeaseSeconds, normalizePaymentQueryWorkerId, paymentError } from "../context/payment.ts";
interface Work {
  readonly orders?: { expirePendingOrders(limit: number): Promise<number> };
  readonly payments: Readonly<Partial<Record<"wechatpay" | "alipay", { readonly scheduler: { processNext(workerId: string, leaseSeconds: number): Promise<unknown> } }>>>;
  readonly refunds: Readonly<Partial<Record<"wechatpay" | "alipay", { readonly scheduler: { runOnce(signal?: AbortSignal): Promise<unknown> } }>>>;
}
export interface PhysicalCommerceCycle {
  readonly results: readonly { readonly lane: string; readonly status: "fulfilled" | "rejected"; readonly value?: unknown; readonly errorCode?: string }[];
}
/** At most one outstanding operation per provider/work kind and one order-expiry batch.
 * Each channel keeps its durable original jobs, leases and uncertainty policy; no sends are retried here.
 * Stop aborts refund transport and drains the existing bounded payment HTTP operation (<=5s),
 * retaining the busy state until database/transport completion. Never abandon a live lease to restart.
 */
export function createPhysicalCommerceCandidateScheduler(candidate: Work | null,
  options: { readonly workerId: string; readonly leaseSeconds?: number; readonly pollMs?: number }) {
  if (!candidate) return null;
  const workerId = normalizePaymentQueryWorkerId(options.workerId), leaseSeconds = normalizePaymentQueryLeaseSeconds(options.leaseSeconds ?? 60), pollMs = options.pollMs ?? 1000;
  if (!Number.isInteger(pollMs) || pollMs < 100 || pollMs > 60000) throw paymentError("调度间隔无效", 400, "PHYSICAL_COMMERCE_SCHEDULER_POLICY_INVALID");
  let mode: "idle" | "once" | "running" = "idle", controller: AbortController | undefined, active: Promise<unknown> | undefined;
  let lastCycle: PhysicalCommerceCycle | null = null;
  let lastCycleAt: number | null = null;
  const providers = (["wechatpay", "alipay"] as const).filter(provider => candidate.payments[provider] || candidate.refunds[provider]);
  if (!providers.length || providers.some(provider => !candidate.payments[provider] || !candidate.refunds[provider])) throw paymentError("收退款调度配置不完整", 503, "PHYSICAL_COMMERCE_WORK_PAIR_REQUIRED");
  const work = [
    ...providers.map(provider => { const payment = candidate.payments[provider]!; return { lane: `${provider}.payment`, run: () => payment.scheduler.processNext(workerId, leaseSeconds) }; }),
    ...providers.map(provider => { const refund = candidate.refunds[provider]!; return { lane: `${provider}.refund`, run: (signal: AbortSignal) => refund.scheduler.runOnce(signal) }; }),
    ...(candidate.orders ? [{ lane: "orders.expiry", run: () => candidate.orders!.expirePendingOrders(100) }] : []),
  ];
  async function cycle(signal: AbortSignal): Promise<PhysicalCommerceCycle> {
    if (signal.aborted) throw paymentError("调度已停止", 409, "PHYSICAL_COMMERCE_SCHEDULER_STOPPED");
    // Start all lanes before awaiting one; a throw/failed claim cannot starve its peers.
    const results = await Promise.allSettled(work.map(async lane => { if (signal.aborted) throw paymentError("调度已停止", 409, "PHYSICAL_COMMERCE_SCHEDULER_STOPPED"); return lane.run(signal); }));
    lastCycle = Object.freeze({ results: Object.freeze(results.map((result, index) => Object.freeze(result.status === "fulfilled"
      ? { lane: work[index]!.lane, status: result.status, value: result.value }
      : { lane: work[index]!.lane, status: result.status, errorCode: "PHYSICAL_COMMERCE_LANE_FAILED" }))) });
    lastCycleAt = Date.now(); return lastCycle;
  }
  function begin(nextMode: "once" | "running", signal?: AbortSignal) {
    if (mode !== "idle") throw paymentError("调度已在运行或停止处理中", 409, "PHYSICAL_COMMERCE_SCHEDULER_BUSY");
    if (signal?.aborted) throw paymentError("调度已停止", 409, "PHYSICAL_COMMERCE_SCHEDULER_STOPPED");
    mode = nextMode; controller = new AbortController();
    const captured = controller, abort = () => captured.abort();
    signal?.addEventListener("abort", abort, { once: true });
    return { signal: captured.signal, finish() { signal?.removeEventListener("abort", abort); mode = "idle"; controller = undefined; active = undefined; } };
  }
  async function stop() { controller?.abort(); await active; }
  return Object.freeze({
    get state() { return Object.freeze({ mode, stopping: controller?.signal.aborted ?? false, lastCycle, lastCycleAt }); },
    runOnce(signal?: AbortSignal) {
      const run = begin("once", signal), promise = cycle(run.signal).finally(run.finish); active = promise; return promise;
    },
    start(signal?: AbortSignal) {
      const run = begin("running", signal);
      const promise = (async () => {
        while (!run.signal.aborted) {
          await cycle(run.signal);
          if (run.signal.aborted) break;
          try { await delay(pollMs, undefined, { signal: run.signal }); }
          catch (error) { if (!run.signal.aborted) throw error; }
        }
      })().finally(run.finish);
      active = promise; return promise;
    },
    stop, abort: stop,
  });
}
