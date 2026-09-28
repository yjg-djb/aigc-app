import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { GenerationAttemptFence } from "../context/ai-generation.ts";
import { privatePublicationFence } from "../context/ai-private-publication.ts";
import type { AppAgentKind } from "../context/agent-app-task.ts";

type DeliveryStage = "artifact_read" | "content_review" | "storage_write" | "storage_read" | "publication_prepare" | "publication_commit" | "design_metadata";
export interface AgentDeliveryTimingEvent {
  readonly version: 1; readonly stageId: string; readonly generationId: string;
  readonly attemptCount: number; readonly agent: AppAgentKind; readonly stage: DeliveryStage;
  readonly state: "started" | "completed" | "failed" | "aborted";
  readonly occurredAt: string; readonly durationMs: number | null;
}
export type AgentDeliveryTimingSink = (event: AgentDeliveryTimingEvent) => void;

/** Diagnostic observations only. Never used as delivery, quality or settlement authority. */
export function createAgentDeliveryTiming(sink?: AgentDeliveryTimingSink, clock = { now: () => new Date(), monotonic: () => performance.now() }) {
  const context = new AsyncLocalStorage<{ agent: AppAgentKind; generationId: string; attemptCount: number; signal: AbortSignal }>();
  function emit(event: AgentDeliveryTimingEvent) {
    try { sink!(Object.freeze(event)); }
    catch (cause) { throw Object.assign(new Error("Agent delivery timing evidence unavailable", { cause }), { code: "AI_AGENT_TIMING_EVIDENCE_FAILED" }); }
  }
  return {
    run<T>(agent: AppAgentKind, value: GenerationAttemptFence, signal: AbortSignal, operation: () => Promise<T>): Promise<T> {
      const fence = privatePublicationFence(value);
      return context.run({ agent, generationId: fence.generationId, attemptCount: fence.attemptCount, signal }, operation);
    },
    async measure<T>(stage: DeliveryStage, operation: () => Promise<T>, operationSignal?: AbortSignal): Promise<T> {
      const active = context.getStore();
      // Non-App callers and user image GETs do not become publication observations.
      if (!active || !sink) return operation();
      const { agent, generationId, attemptCount } = active;
      const signal = operationSignal ?? active.signal;
      active.signal.throwIfAborted(); signal.throwIfAborted();
      const aborted = () => active.signal.aborted || signal.aborted;
      const base = { version: 1 as const, stageId: randomUUID(), agent, generationId, attemptCount, stage };
      emit({ ...base, state: "started", occurredAt: clock.now().toISOString(), durationMs: null });
      const started = clock.monotonic();
      const finish = (state: "completed" | "failed" | "aborted") => emit({ ...base, state,
        occurredAt: clock.now().toISOString(), durationMs: Math.max(0, Math.floor(clock.monotonic() - started)) });
      let result: T;
      try { result = await operation(); }
      catch (cause) {
        try { finish(aborted() ? "aborted" : "failed"); }
        catch (recording) { throw new AggregateError([cause, recording], "Operation and timing evidence failed", { cause: recording }); }
        throw cause;
      }
      // A late return after cancellation is observable, but cannot claim completion.
      // Commit acknowledgement may already be durable: only the database decides that.
      finish(aborted() ? "aborted" : "completed");
      return result;
    },
  };
}
