import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { agentWorkspaceError, canvasPending } from "../agents/useAgentWorkspace.ts";
import { createSessionBoundIdempotencyKey } from "../../platform/network/idempotencyKey.ts";
import { displayAdmissionRejected } from "../agents/displayAdmission.ts";
import { prepareVehicleProduct, vehicleProductCommandReference, type AgentTask, type AgentTerms,
  type VehicleProductCommand, type VehicleProductInput } from "../../shared/ai/agentClient/index.ts";

export type VehicleProductResult = Readonly<{ task: AgentTask; intent: VehicleProductInput }>;
type State = { readonly binding: string; readonly busy: boolean; readonly error: string | null;
  readonly pending: VehicleProductCommand | null; readonly result: VehicleProductResult | null; readonly recoveryRequired: boolean };
const initial = (binding: string): State => ({ binding, busy: false, error: null, pending: null, result: null, recoveryRequired: false });

/** The server draft owns the exact paid command across retries and session interruptions. */
export function useVehicleProductGeneration(client: AgentWorkspaceClient | null, binding: string, active: boolean, terms: AgentTerms | null) {
  const [stored, setStored] = useState<State>(() => initial(binding)), state = stored.binding === binding ? stored : initial(binding);
  const lease = useRef<{ client: AgentWorkspaceClient; binding: string; active: boolean; busy: boolean; controller: AbortController } | null>(null);
  const pending = useRef<{ binding: string; command: VehicleProductCommand | null }>({ binding, command: null });
  const uncertain = useRef(new Set<string>());
  useLayoutEffect(() => {
    if (pending.current.binding !== binding) { pending.current = { binding, command: null }; uncertain.current.clear(); }
    if (!client || !active) return;
    const owner = { client, binding, active: true, busy: false, controller: new AbortController() }; lease.current = owner;
    // Reads/submissions from the previous visit were fenced on blur. Their busy
    // flag must not stop this visit from observing the retained task or draft.
    void Promise.resolve().then(() => {
      if (owner.active && !owner.busy) setStored(current => current.binding === binding ? { ...current, busy: false } : initial(binding));
    });
    return () => { owner.active = false; owner.controller.abort(); if (lease.current === owner) lease.current = null; };
  }, [client, binding, active]);
  function patch(owner: NonNullable<typeof lease.current>, value: Partial<State>) {
    if (owner.active && lease.current === owner) setStored(current => ({ ...(current.binding === binding ? current : initial(binding)), ...value }));
  }
  async function send(command: VehicleProductCommand) {
    const owner = lease.current;
    if (!owner?.active || owner.client !== client || owner.binding !== binding || owner.busy) return;
    owner.busy = true; pending.current = { binding, command }; patch(owner, { busy: true, pending: command, error: null });
    const key = command.body.idempotencyKey, wasUncertain = uncertain.current.has(key); let stage: "save" | "submit" = "save";
    try {
      const draft = await owner.client.saveVehicleProductDraft(command, owner.controller.signal);
      if (!owner.active) return;
      stage = "submit"; uncertain.current.add(key);
      const receipt = await owner.client.submitVehicleProductDraft(draft, owner.controller.signal);
      if (!owner.active) return;
      uncertain.current.delete(key); pending.current = { binding, command: null };
      patch(owner, { pending: null, result: { task: receipt.item, intent: command.body.input }, error: null });
    } catch (error) {
      if (owner.active) {
        const failure = error && typeof error === "object" ? error as { kind?: unknown; code?: unknown; status?: unknown } : {};
        const blocked = stage === "save" && failure.kind === "server" && failure.status === 409 && failure.code === "AI_VEHICLE_DRAFT_UNRESOLVED";
        const definite = failure.kind === "server" && (failure.status === 409 && failure.code === "AI_AGENT_APP_PRICE_CHANGED"
          || stage === "submit" && (displayAdmissionRejected(error, "vehicle")
            || failure.status === 429 && ["AI_EXPERIENCE_LIMIT", "AI_EXPERIENCE_RATE_LIMIT", "AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED", "AI_DAILY_IDENTITY_QUOTA_EXCEEDED", "AI_REAL_NAME_REQUIRED_FOR_QUOTA", "AI_CREDITS_INSUFFICIENT", "AI_CREDITS_EXPIRED", "AI_DAILY_QUOTA_EXCEEDED", "AI_ACTIVE_LIMIT_EXCEEDED"].includes(String(failure.code))));
        if (!wasUncertain && (definite || blocked)) { uncertain.current.delete(key); pending.current = { binding, command: null }; patch(owner, { pending: null, recoveryRequired: blocked }); }
        patch(owner, { error: agentWorkspaceError(error) });
      }
    } finally { owner.busy = false; patch(owner, { busy: false }); }
  }
  async function refresh() {
    const owner = lease.current, result = state.result;
    if (!owner?.active || owner.client !== client || owner.busy || !result) return;
    owner.busy = true; patch(owner, { busy: true, error: null });
    try {
      const ref = { version: 1 as const, accountId: owner.client.accountId, projectId: result.task.projectId, agent: "display" as const, id: result.task.id };
      const task = await owner.client.get(ref, owner.controller.signal);
      if (owner.active) setStored(current => current.binding !== binding || current.result?.task.id !== task.id ? current : { ...current, result: { ...result, task } });
    } catch (error) { if (owner.active) patch(owner, { error: agentWorkspaceError(error, "read") }); }
    finally { owner.busy = false; patch(owner, { busy: false }); }
  }
  useEffect(() => {
    if (!active || state.busy || state.error || !canvasPending(state.result?.task ?? null)) return;
    const timer = setTimeout(() => { void refresh(); }, 2000); return () => clearTimeout(timer);
  });
  return { ...state,
    start(input: VehicleProductInput) {
      const owner = lease.current;
      if (!owner?.active || owner.busy || pending.current.command || state.recoveryRequired || !terms || canvasPending(state.result?.task ?? null)) return;
      void send(prepareVehicleProduct(owner.client.accountId, createSessionBoundIdempotencyKey(binding, "ai-agent-draft"), terms, input));
    },
    resume() { const command = pending.current.binding === binding ? pending.current.command : null; if (command) void send(command); },
    refresh,
    async restore(command: VehicleProductCommand) {
      const owner = lease.current;
      if (!owner?.active || owner.busy || command.accountId !== owner.client.accountId) return;
      uncertain.current.add(command.body.idempotencyKey); owner.busy = true; pending.current = { binding, command };
      patch(owner, { busy: true, pending: command, error: null });
      try {
        const task = await owner.client.get(vehicleProductCommandReference(command), owner.controller.signal);
        if (owner.active) { pending.current = { binding, command: null }; patch(owner, { pending: null, result: { task, intent: command.body.input } }); }
      } catch (error) { if (owner.active) patch(owner, { error: agentWorkspaceError(error, "read") }); }
      finally { owner.busy = false; patch(owner, { busy: false }); }
    },
    hydrate(result: VehicleProductResult) {
      const owner = lease.current;
      if (!owner?.active || owner.busy || pending.current.command || result.task.agent !== "display" || result.task.projectId !== result.intent.projectId) return false;
      patch(owner, { result, error: null }); return true;
    },
    async cancel() {
      const owner = lease.current, result = state.result;
      if (!owner?.active || owner.busy || !result?.task.canCancel) return;
      owner.busy = true; patch(owner, { busy: true, error: null });
      try {
        const ref = { version: 1 as const, accountId: owner.client.accountId, projectId: result.task.projectId, agent: "display" as const, id: result.task.id };
        const receipt = await owner.client.cancel(ref, ref.id, owner.controller.signal);
        if (owner.active) setStored(current => current.binding !== binding || current.result?.task.id !== ref.id ? current : { ...current, result: { ...result, task: receipt.item } });
      } catch (error) { if (owner.active) patch(owner, { error: agentWorkspaceError(error) }); }
      finally { owner.busy = false; patch(owner, { busy: false }); }
    },
    acknowledgeRecovery() { const owner = lease.current; if (owner?.active) patch(owner, { recoveryRequired: false }); },
  };
}
