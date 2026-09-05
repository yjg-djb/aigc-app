import type { MobileApiClient } from "../../platform/network/apiClient.ts";
import { MobileApiError, isMobileApiError } from "../../platform/network/apiError.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { createSessionBoundAiRepository } from "./aiSessionRepository.ts";
import { normalizeAiDesignSessionInput } from "./aiDesignSessionCreateMutation.ts";
import { assertAiDesignDraftProgress, canEditAiDesignDraft, initialAiDesignDraftState, type AiDesignDraftState } from "./aiDesignDraftState.ts";
import { classifyAiTaskFailure } from "./aiTaskState.ts";
import type { AiDesignIntentInput, AiDesignSession, AiDesignSessionInput } from "./aiTypes.ts";

type DraftCommand =
  | { readonly operation: "create"; readonly key: string; readonly input: AiDesignSessionInput }
  | { readonly operation: "intent"; readonly key: string; readonly sessionId: string; readonly input: AiDesignIntentInput };
export type AiDesignDraftOutcome = "ready" | "unconfirmed" | "blocked" | "discarded";
export type AiDesignDraftOptions = {
  readonly client: MobileApiClient;
  readonly sessionBinding: string;
  readonly currentSessionBinding: () => string | null;
};

function retainedInput<T>(value: T): T {
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length > 256 * 1024 || /data:(?:image|video|audio)\//iu.test(serialized)) throw new Error("unsupported draft input");
    return JSON.parse(serialized) as T;
  } catch {
    throw new MobileApiError({ kind: "configuration", code: "AI_DESIGN_DRAFT_INPUT_INVALID", message: "设计输入无法保存，请检查文字或素材引用。" });
  }
}

/** Draft-only commands. Provider generation, application and native media belong to later integration steps. */
export function createAiDesignDraftController(options: AiDesignDraftOptions) {
  let state = initialAiDesignDraftState;
  let command: DraftCommand | null = null;
  let busy = false, disposed = false, epoch = 0;
  const listeners = new Set<() => void>();
  const repository = createSessionBoundAiRepository(options.client, options.sessionBinding, () => disposed ? null : options.currentSessionBinding());
  function publish(next: AiDesignDraftState) { state = next; for (const listener of listeners) listener(); }
  function validSession(): boolean {
    if (disposed) return false;
    if (options.sessionBinding.length >= 16 && options.currentSessionBinding() === options.sessionBinding) return true;
    disposed = true; epoch++; command = null;
    publish({ ...initialAiDesignDraftState, phase: "unavailable" }); listeners.clear(); return false;
  }
  function current(ticket: number): boolean { return validSession() && epoch === ticket; }
  function capture(next: DraftCommand) {
    command = next;
    state = { ...state, pending: { operation: next.operation, key: next.key, expectedVersion: next.operation === "intent" ? next.input.expectedVersion : null }, canRetryUnconfirmed: false, canUseLatestVersion: false, lastResolution: null };
  }
  function accept(session: AiDesignSession, commandVerified: boolean, resolution: "receipt-verified" | "creation-lookup-verified" = "receipt-verified") {
    assertAiDesignDraftProgress(state.session, session);
    if (state.sessionId && session.id !== state.sessionId) throw new MobileApiError({ kind: "protocol", code: "AI_DESIGN_SESSION_READ_TARGET_MISMATCH", message: "返回的设计会话不属于当前目标。" });
    if (commandVerified) command = null;
    const canUseLatestVersion = command?.operation === "intent" && session.version > command.input.expectedVersion;
    publish({ ...state, sessionId: session.id, session, pending: commandVerified ? null : state.pending,
      phase: canUseLatestVersion ? "conflict" : command ? "unconfirmed" : "ready",
      canUseLatestVersion, canRetryUnconfirmed: commandVerified ? false : state.canRetryUnconfirmed,
      lastResolution: commandVerified ? resolution : state.lastResolution, failure: commandVerified || !command ? null : state.failure });
  }
  async function run(load: () => Promise<AiDesignSession>, writing: boolean, creationLookup = false): Promise<AiDesignDraftOutcome> {
    if (!validSession() || busy) return "blocked";
    busy = true; const ticket = ++epoch;
    publish({ ...state, phase: writing ? "writing" : "reading", canUseLatestVersion: false });
    try {
      if (!current(ticket)) return "discarded";
      const session = await load();
      if (!current(ticket)) return "discarded";
      accept(session, writing || creationLookup, creationLookup ? "creation-lookup-verified" : "receipt-verified");
      return current(ticket) ? command ? "unconfirmed" : "ready" : "discarded";
    } catch (error) {
      if (!current(ticket)) return "discarded";
      // A 404 can be the authority GET after a committed POST. Retrying the original key is safe;
      // allocating a new command is not. The API does not expose a create-by-key GET endpoint.
      const failure = writing && isMobileApiError(error) && error.status === 404
        ? { ...classifyAiTaskFailure(error, true), kind: "unconfirmed" as const, recovery: "same-key" as const,
          message: "尚未读取到设计会话，请保留原请求并重试确认。" }
        : classifyAiTaskFailure(error, writing);
      publish({ ...state, phase: failure.kind === "conflict" ? "conflict" : "unconfirmed", failure,
        canRetryUnconfirmed: command !== null && (writing ? failure.recovery === "same-key" : failure.recovery === "sign-in" ? false : state.canRetryUnconfirmed), canUseLatestVersion: false });
      return "unconfirmed";
    } finally { busy = false; }
  }
  function execute(pending: DraftCommand): Promise<AiDesignDraftOutcome> {
    return run(() => pending.operation === "create" ? repository.createDesignSession(pending.input, pending.key)
      : repository.analyzeDesignIntent(pending.sessionId, pending.input, pending.key), true);
  }
  function inputFailure(error: unknown): AiDesignDraftOutcome {
    publish({ ...state, phase: "unconfirmed", failure: classifyAiTaskFailure(error, false) }); return "unconfirmed";
  }
  return {
    getState(): AiDesignDraftState { validSession(); return state; },
    subscribe(listener: () => void): () => void { if (validSession()) listeners.add(listener); return () => { listeners.delete(listener); }; },
    async createDraft(input: AiDesignSessionInput): Promise<AiDesignDraftOutcome> {
      if (!validSession() || busy || command || state.sessionId) return "blocked";
      try {
        const retained = normalizeAiDesignSessionInput(retainedInput(input));
        capture({ operation: "create", key: createSessionBoundIdempotencyKey(options.sessionBinding, "ai-design-session-create"), input: retained });
        return execute(command!);
      } catch (error) { return inputFailure(error); }
    },
    restore(sessionId: string): Promise<AiDesignDraftOutcome> {
      if (!validSession() || busy || command || state.sessionId) return Promise.resolve("blocked");
      state = { ...state, sessionId: sessionId.trim().toLowerCase() };
      return run(() => repository.getDesignSession(sessionId), false);
    },
    async saveIntent(prompt: string, history: readonly unknown[] = []): Promise<AiDesignDraftOutcome> {
      if (!validSession() || busy || command || !state.session || !canEditAiDesignDraft(state.session)) return "blocked";
      try {
        if (prompt.length > 5000 || history.length > 10) throw new MobileApiError({ kind: "configuration", code: "AI_DESIGN_DRAFT_INPUT_TOO_LARGE", message: "设计说明或对话记录过长，请精简后保存。" });
        const input = retainedInput({ prompt, history, expectedVersion: state.session.version });
        capture({ operation: "intent", key: createSessionBoundIdempotencyKey(options.sessionBinding, "ai-design-intent"), sessionId: state.session.id, input });
        return execute(command!);
      } catch (error) { return inputFailure(error); }
    },
    refresh(): Promise<AiDesignDraftOutcome> {
      if (!validSession() || busy || !state.sessionId) return Promise.resolve("blocked");
      const id = state.sessionId;
      return run(() => repository.getDesignSession(id), false);
    },
    retryUnconfirmed(): Promise<AiDesignDraftOutcome> {
      if (!validSession() || busy || !command || !state.canRetryUnconfirmed) return Promise.resolve("blocked");
      return execute(command);
    },
    readUnconfirmedCreation(): Promise<AiDesignDraftOutcome> {
      if (!validSession() || busy || command?.operation !== "create") return Promise.resolve("blocked");
      const pending = command;
      return run(() => repository.readDesignSessionCreation(pending.input, pending.key), false, true);
    },
    /** Explicitly use a newer GET state. This does not assert that the old command received a valid receipt. */
    useLatestVersion(): boolean {
      if (!validSession() || busy || !command || command.operation !== "intent" || !state.canUseLatestVersion || !state.session || state.session.version <= command.input.expectedVersion) return false;
      command = null;
      publish({ ...state, phase: "ready", pending: null, canUseLatestVersion: false, canRetryUnconfirmed: false, lastResolution: "using-latest-authority", failure: null });
      return true;
    },
    pause(): void {
      if (!validSession()) return;
      epoch++;
      publish({ ...state, phase: command ? "unconfirmed" : state.session ? "ready" : "idle", canRetryUnconfirmed: Boolean(command) && (state.phase === "writing" || state.canRetryUnconfirmed), canUseLatestVersion: false });
    },
    dispose(): void { disposed = true; epoch++; command = null; state = initialAiDesignDraftState; listeners.clear(); },
  };
}
