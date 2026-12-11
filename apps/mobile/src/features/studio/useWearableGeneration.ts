import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { agentWorkspaceError, canvasPending } from "../agents/useAgentWorkspace.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { prepareWearable, wearableCommandReference, type AgentTerms, type WearableCommand, type WearableInput, type WearableView } from "../../shared/ai/agentClient/index.ts";
import { matchesWearableDetail, matchesWearableSelection, type WearableResult } from "./wearableDisplayState.ts";
import type { SelectableWearable } from "./wearableSelection.ts";
import { displayAdmissionRejected } from "../agents/displayAdmission.ts";

type State = { readonly binding: string; readonly busy: boolean; readonly error: string | null;
  readonly pending: WearableCommand | null; readonly result: WearableResult | null;
  readonly views: Readonly<Partial<Record<WearableView, WearableResult>>>; readonly recoveryRequired: boolean };
const initial = (binding: string): State => ({ binding, busy: false, error: null, pending: null, result: null, views: {}, recoveryRequired: false });

/** Local screen state; the server draft is the durable owner of the exact paid command. */
export function useWearableGeneration(client: AgentWorkspaceClient | null, binding: string, active: boolean, terms: AgentTerms | null) {
  const [stored, setStored] = useState<State>(() => initial(binding));
  const state = stored.binding === binding ? stored : initial(binding);
  const lease = useRef<{ client: AgentWorkspaceClient; binding: string; active: boolean; busy: boolean; controller: AbortController } | null>(null);
  const pending = useRef<{ binding: string; command: WearableCommand | null }>({ binding, command: null });
  const uncertain = useRef(new Set<string>());
  useLayoutEffect(() => {
    if (pending.current.binding !== binding) { pending.current = { binding, command: null }; uncertain.current.clear(); }
    if (!client || !active) return;
    const owner = { client, binding, active: true, busy: false, controller: new AbortController() };
    lease.current = owner;
    void Promise.resolve().then(() => {
      if (owner.active && !owner.busy) setStored(current => current.binding === binding ? { ...current, busy: false } : initial(binding));
    });
    return () => { owner.active = false; owner.controller.abort(); if (lease.current === owner) lease.current = null; };
  }, [client, binding, active]);
  function patch(owner: NonNullable<typeof lease.current>, value: Partial<State>) {
    if (owner.active && lease.current === owner) setStored(current => ({ ...(current.binding === binding ? current : initial(binding)), ...value }));
  }
  function accept(owner: NonNullable<typeof lease.current>, result: WearableResult) {
    if (!owner.active || lease.current !== owner) return;
    setStored(current => {
      const previous = current.binding === binding ? current : initial(binding);
      // A new primary result invalidates all cached details from the previous combination.
      const primary = result.intent.overallGenerationId === null;
      const views = primary ? { [result.intent.view]: result } : { ...previous.views, [result.intent.view]: result };
      return { ...previous, pending: null, result, views, error: null };
    });
  }
  async function send(command: WearableCommand) {
    const owner = lease.current;
    if (!owner?.active || owner.client !== client || owner.binding !== binding || owner.busy) return;
    owner.busy = true; pending.current = { binding, command }; patch(owner, { busy: true, pending: command, error: null });
    const key = command.body.idempotencyKey, wasUncertain = uncertain.current.has(key);
    let stage: "save" | "submit" = "save";
    try {
      const draft = await owner.client.saveWearableDraft(command, owner.controller.signal);
      if (!owner.active) return;
      stage = "submit"; uncertain.current.add(key);
      const receipt = await owner.client.submitWearableDraft(draft, owner.controller.signal);
      if (!owner.active) return;
      uncertain.current.delete(key);
      pending.current = { binding, command: null };
      accept(owner, { task: receipt.item, intent: command.body.input });
    } catch (error) {
      if (owner.active) {
        const failure = error && typeof error === "object" ? error as { kind?: unknown; code?: unknown; status?: unknown } : {};
        const blockedByDraft = stage === "save" && failure.kind === "server" && failure.status === 409 && failure.code === "AI_WEARABLE_DRAFT_UNRESOLVED";
        const definite = failure.kind === "server" && (failure.status === 409 && failure.code === "AI_AGENT_APP_PRICE_CHANGED"
          || stage === "submit" && (displayAdmissionRejected(error, "wearable")
            || failure.status === 429 && ["AI_EXPERIENCE_LIMIT", "AI_EXPERIENCE_RATE_LIMIT", "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED", "AI_DAILY_IDENTITY_QUOTA_EXCEEDED", "AI_REAL_NAME_REQUIRED_FOR_QUOTA", "AI_CREDITS_INSUFFICIENT", "AI_CREDITS_EXPIRED", "AI_DAILY_QUOTA_EXCEEDED", "AI_ACTIVE_LIMIT_EXCEEDED"].includes(String(failure.code))));
        if (!wasUncertain && (definite || blockedByDraft)) {
          uncertain.current.delete(key); pending.current = { binding, command: null }; patch(owner, { pending: null, recoveryRequired: blockedByDraft });
        }
        patch(owner, { error: agentWorkspaceError(error) });
      }
    } finally { owner.busy = false; patch(owner, { busy: false }); }
  }
  async function refresh() {
    const owner = lease.current, result = state.result;
    if (!owner?.active || owner.client !== client || owner.busy || !result) return;
    owner.busy = true; patch(owner, { busy: true, error: null });
    try {
      const reference = { version: 1 as const, accountId: owner.client.accountId, projectId: result.task.projectId,
        agent: "display" as const, id: result.task.id };
      const task = await owner.client.get(reference, owner.controller.signal);
      if (owner.active) {
        const updated = { ...result, task };
        setStored(current => current.binding !== binding || current.result?.task.id !== task.id ? current
          : { ...current, result: updated, views: { ...current.views, [updated.intent.view]: updated } });
      }
    } catch (error) { if (owner.active) patch(owner, { error: agentWorkspaceError(error, "read") }); }
    finally { owner.busy = false; patch(owner, { busy: false }); }
  }
  useEffect(() => {
    if (!active || state.busy || state.error || !canvasPending(state.result?.task ?? null)) return;
    const timer = setTimeout(() => { void refresh(); }, 2000);
    return () => clearTimeout(timer);
  });
  return { ...state,
    start(input: WearableInput) {
      const owner = lease.current;
      if (!owner?.active || owner.busy || pending.current.command || state.recoveryRequired || !terms || canvasPending(state.result?.task ?? null)) return;
      const key = createSessionBoundIdempotencyKey(binding, "ai-agent-draft");
      const command = prepareWearable(owner.client.accountId, key, terms, input);
      void send(command);
    },
    resume() { const command = pending.current.binding === binding ? pending.current.command : null; if (command) void send(command); },
    refresh,
    async restore(command: WearableCommand) {
      const owner = lease.current;
      if (!owner?.active || owner.busy || command.accountId !== owner.client.accountId) return;
      const reference = wearableCommandReference(command);
      uncertain.current.add(command.body.idempotencyKey);
      owner.busy = true; pending.current = { binding, command }; patch(owner, { busy: true, pending: command, error: null });
      try {
        const task = await owner.client.get(reference, owner.controller.signal);
        if (!owner.active) return;
        pending.current = { binding, command: null };
        accept(owner, { task, intent: command.body.input });
      } catch (error) { if (owner.active) patch(owner, { error: agentWorkspaceError(error, "read") }); }
      finally { owner.busy = false; patch(owner, { busy: false }); }
    },
    selectView(view: WearableView) {
      const owner = lease.current, result = state.views[view];
      if (!owner?.active || owner.busy || !result || state.pending) return false;
      patch(owner, { result, error: null }); return true;
    },
    hydrate(result: WearableResult, parent: WearableResult | null, items: readonly SelectableWearable[]) {
      const owner = lease.current;
      if (!owner?.active || owner.busy || pending.current.command || result.task.agent !== "display"
        || !matchesWearableSelection(result, items, result.intent.modelId, result.intent.scene)
        || (result.intent.overallGenerationId === null ? parent !== null
          : !matchesWearableDetail(result, parent, items, result.intent.modelId, result.intent.scene))) return false;
      patch(owner, { result, views: { ...(parent ? { overall: parent } : {}), [result.intent.view]: result }, error: null });
      return true;
    },
    async cancel() {
      const owner = lease.current, result = state.result;
      if (!owner?.active || owner.busy || !result?.task.canCancel) return;
      owner.busy = true; patch(owner, { busy: true, error: null });
      try {
        const ref = { version: 1 as const, accountId: owner.client.accountId, projectId: result.task.projectId,
          agent: "display" as const, id: result.task.id };
        const receipt = await owner.client.cancel(ref, ref.id, owner.controller.signal);
        if (owner.active) {
          const updated = { ...result, task: receipt.item };
          setStored(current => current.binding !== binding || current.result?.task.id !== ref.id ? current
            : { ...current, result: updated, views: { ...current.views, [updated.intent.view]: updated } });
        }
      } catch (error) { if (owner.active) patch(owner, { error: agentWorkspaceError(error) }); }
      finally { owner.busy = false; patch(owner, { busy: false }); }
    },
    clearError() { const owner = lease.current; if (owner?.active) patch(owner, { error: null }); },
    acknowledgeRecovery() { const owner = lease.current; if (owner?.active) patch(owner, { recoveryRequired: false }); },
  };
}
