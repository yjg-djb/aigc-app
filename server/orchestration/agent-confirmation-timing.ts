import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";

export interface AgentConfirmationTimingEvent {
  readonly version: 1; readonly requestId: string; readonly stageId: string; readonly generationId: string;
  readonly stage: "confirmation" | "task_read" | "confirmation_commit";
  readonly state: "started" | "returned" | "threw";
  readonly occurredAt: string; readonly durationMs: number | null;
}
export type AgentConfirmationTimingSink = (event: AgentConfirmationTimingEvent) => void;
type Stage = AgentConfirmationTimingEvent["stage"];
type Measure = <T>(stage: Exclude<Stage, "confirmation">, operation: () => Promise<T>) => Promise<T>;

/** Observes the save service, not a worker attempt or the client's click-to-visible time.
 * A thrown commit can already be durable. Only repository readback/replay decides that. */
export function createAgentConfirmationTiming(sink?: AgentConfirmationTimingSink,
  clock = { now: () => new Date(), monotonic: () => performance.now() }) {
  return {
    async run<T>(generationId: string, operation: (measure: Measure) => Promise<T>): Promise<T> {
      if (!sink) return operation((_stage, step) => step());
      const requestId = randomUUID();
      function emit(event: AgentConfirmationTimingEvent) {
        try { sink!(Object.freeze(event)); }
        catch (cause) { throw Object.assign(new Error("Confirmation timing evidence unavailable", { cause }), { code: "AI_AGENT_TIMING_EVIDENCE_FAILED" }); }
      }
      async function measure<R>(stage: Stage, step: () => Promise<R>): Promise<R> {
        const base = { version: 1 as const, requestId, stageId: randomUUID(), generationId, stage };
        emit({ ...base, state: "started", occurredAt: clock.now().toISOString(), durationMs: null });
        const started = clock.monotonic();
        const finish = (state: "returned" | "threw") => emit({ ...base, state,
          occurredAt: clock.now().toISOString(), durationMs: Math.max(0, Math.floor(clock.monotonic() - started)) });
        let result: R;
        try { result = await step(); }
        catch (cause) {
          try { finish("threw"); }
          catch (recording) { throw new AggregateError([cause, recording], "Confirmation and timing evidence failed", { cause: recording }); }
          throw cause;
        }
        finish("returned");
        return result;
      }
      return measure("confirmation", () => operation(measure));
    },
  };
}
