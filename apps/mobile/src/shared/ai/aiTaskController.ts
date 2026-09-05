import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { assertAiPollProgress, isAiGenerationTerminal, pollAiGeneration } from "./aiPolling.ts";
import { createSessionBoundAiRepository } from "./aiSessionRepository.ts";
import { classifyAiTaskFailure, initialAiTaskState, type AiTaskState } from "./aiTaskState.ts";
import type { AiGenerationInput, AiGenerationJob, AiGenerationKind } from "./aiTypes.ts";

type PendingCommand =
  | { readonly operation: "create"; readonly key: string; readonly kind: AiGenerationKind; readonly input: AiGenerationInput }
  | { readonly operation: "cancel"; readonly key: string; readonly generationId: string; readonly expectedStatus: "queued" | "running"; readonly expectedAttemptCount: number };

export type AiTaskOutcome = "settled" | "paused" | "blocked" | "discarded";
export type AiTaskControllerOptions = {
  readonly client: MobileApiClient;
  readonly sessionBinding: string;
  readonly currentSessionBinding: () => string | null;
  readonly wait?: (delayMs: number, signal: AbortSignal) => Promise<void>;
  readonly maximumPolls?: number;
};

/** A screen-owned observer/command controller. It is neither a cache nor durable draft storage. */
export function createAiTaskController(options: AiTaskControllerOptions) {
  let state: AiTaskState = initialAiTaskState;
  let pending: PendingCommand | null = null;
  let busy = false;
  let busyTicket = 0;
  let disposed = false;
  let epoch = 0;
  let observation: AbortController | null = null;
  const listeners = new Set<() => void>();
  const repository = createSessionBoundAiRepository(options.client, options.sessionBinding,
    () => disposed ? null : options.currentSessionBinding());

  function publish(value: AiTaskState) {
    state = value;
    for (const listener of listeners) listener();
  }

  function validSession(): boolean {
    if (disposed) return false;
    if (options.sessionBinding.length >= 16 && options.currentSessionBinding() === options.sessionBinding) return true;
    disposed = true;
    epoch += 1;
    observation?.abort();
    pending = null;
    publish({ ...initialAiTaskState, phase: "unavailable" });
    listeners.clear();
    return false;
  }

  function current(ticket: number): boolean {
    return validSession() && epoch === ticket;
  }

  function accept(job: AiGenerationJob) {
    if (state.job) assertAiPollProgress(state.job, job);
    if (pending?.operation === "create" || (pending?.operation === "cancel" && (
      job.status !== pending.expectedStatus || job.attemptCount !== pending.expectedAttemptCount
    ))) pending = null;
    publish({
      phase: isAiGenerationTerminal(job.status) ? "terminal" : "observing",
      generationId: job.id, job, pendingOperation: pending?.operation ?? null, pauseReason: null,
      canRetryUnconfirmed: pending !== null && state.canRetryUnconfirmed,
      failure: pending ? state.failure : null,
    });
  }

  async function observe(job: AiGenerationJob, ticket: number): Promise<AiTaskOutcome> {
    if (!current(ticket)) return "discarded";
    accept(job);
    if (!current(ticket)) return "discarded";
    if (isAiGenerationTerminal(job.status)) return "settled";
    const abort = new AbortController();
    observation = abort;
    const outcome = await pollAiGeneration({
      initialJob: job,
      signal: abort.signal,
      maximumPolls: options.maximumPolls,
      wait: (delay) => (options.wait ?? waitForAiPoll)(delay, abort.signal),
      load: () => repository.getGeneration(job.id),
      onProgress: (progress) => { if (current(ticket)) accept(progress); },
    });
    if (!current(ticket)) return "discarded";
    if (outcome.status === "terminal") return "settled";
    publish({ ...state, phase: "paused", pauseReason: outcome.reason });
    return "paused";
  }

  async function run(load: () => Promise<AiGenerationJob>, writing: boolean): Promise<AiTaskOutcome> {
    if (!validSession() || busy) return "blocked";
    busy = true;
    observation?.abort();
    observation = null;
    const ticket = ++epoch;
    busyTicket = ticket;
    publish({ ...state, phase: writing ? "submitting" : "reading", failure: writing ? null : state.failure, pauseReason: null,
      canRetryUnconfirmed: writing ? false : state.canRetryUnconfirmed });
    let awaitingWrite = writing;
    try {
      const job = await load();
      if (!current(ticket)) return "discarded";
      awaitingWrite = false;
      busy = false;
      return await observe(job, ticket);
    } catch (error) {
      if (!current(ticket)) return "discarded";
      const failure = classifyAiTaskFailure(error, awaitingWrite);
      // The repository includes POST + GET. Even a 4xx may belong to the GET after a committed write.
      // Retain the command until authority resolves it; never infer that a new creation is safe here.
      const canRetryUnconfirmed = pending !== null && (awaitingWrite ? failure.recovery === "same-key"
        : failure.recovery === "sign-in" ? false : state.canRetryUnconfirmed);
      publish({ ...state, phase: "paused", pendingOperation: pending?.operation ?? null, canRetryUnconfirmed, pauseReason: "error", failure });
      return "paused";
    } finally {
      if (busyTicket === ticket) busy = false;
      if (epoch === ticket) observation = null;
    }
  }

  function execute(command: PendingCommand): Promise<AiTaskOutcome> {
    return run(() => command.operation === "create"
      ? repository.createGeneration(command.kind, command.input, command.key)
      : repository.requestGenerationCancellation(command.generationId, command.expectedStatus, command.expectedAttemptCount, command.key), true);
  }

  return {
    getState(): AiTaskState { validSession(); return state; },
    subscribe(listener: () => void): () => void {
      if (validSession()) listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    async submit(kind: AiGenerationKind, input: AiGenerationInput): Promise<AiTaskOutcome> {
      if (!validSession() || busy || state.generationId !== null) return "blocked";
      try {
        // Isolate the exact retry payload from later edits to the caller's form, including nested attributes.
        const retainedInput = JSON.parse(JSON.stringify(input)) as AiGenerationInput;
        const key = createSessionBoundIdempotencyKey(options.sessionBinding, "ai-generation-create");
        pending = { operation: "create", key, kind, input: retainedInput };
        state = { ...state, generationId: key, pendingOperation: "create" };
        return await execute(pending);
      } catch (error) {
        publish({ ...state, phase: "paused", pauseReason: "error", failure: classifyAiTaskFailure(error, false) });
        return "paused";
      }
    },
    /** Restore only a reference. Every fact is obtained from an authenticated GET. Never resubmits. */
    async restore(generationId: string): Promise<AiTaskOutcome> {
      if (!validSession() || busy || state.generationId !== null) return "blocked";
      state = { ...state, generationId };
      return run(() => repository.getGeneration(generationId), false);
    },
    async resume(): Promise<AiTaskOutcome> {
      if (!validSession() || busy || !state.generationId) return "blocked";
      const generationId = state.generationId;
      return run(() => repository.getGeneration(generationId), false);
    },
    pause(): void {
      if (!validSession() || !state.generationId || state.phase === "terminal") return;
      epoch += 1;
      observation?.abort();
      publish({ ...state, phase: "paused", pauseReason: "client-stopped",
        canRetryUnconfirmed: pending !== null && (state.phase === "submitting" || state.canRetryUnconfirmed) });
    },
    async cancel(): Promise<AiTaskOutcome> {
      if (!validSession() || busy || pending || !state.job || (state.job.status !== "queued" && state.job.status !== "running")) return "blocked";
      pending = {
        operation: "cancel", key: createSessionBoundIdempotencyKey(options.sessionBinding, "ai-generation-cancel"),
        generationId: state.job.id, expectedStatus: state.job.status, expectedAttemptCount: state.job.attemptCount,
      };
      state = { ...state, pendingOperation: "cancel" };
      return execute(pending);
    },
    async retryUnconfirmed(): Promise<AiTaskOutcome> {
      if (!validSession() || busy || !pending || !state.canRetryUnconfirmed) return "blocked";
      return execute(pending);
    },
    reset(): boolean {
      if (!validSession() || busy || pending || (state.job !== null && !isAiGenerationTerminal(state.job.status))) return false;
      publish(initialAiTaskState);
      return true;
    },
    dispose(): void {
      disposed = true;
      epoch += 1;
      observation?.abort();
      observation = null;
      pending = null;
      state = initialAiTaskState;
      listeners.clear();
    },
  };
}

/** Abort clears the timer; it stops observation, never the server's worker. */
function waitForAiPoll(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const complete = () => { clearTimeout(timer); signal.removeEventListener("abort", complete); resolve(); };
    const timer = setTimeout(complete, delayMs);
    signal.addEventListener("abort", complete, { once: true });
    if (signal.aborted) complete();
  });
}
