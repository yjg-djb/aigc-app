import { useEffect, useRef, useState } from "react";
import { agentWorkspaceError, type AgentWorkspaceClient, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import type { TaskReference } from "../../shared/ai/agentClient/index.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";
import type { useVehicleProductSelection } from "./useVehicleProductSelection.ts";
import type { useVehicleProductGeneration } from "./useVehicleProductGeneration.ts";
import type { useVehicleProductTaskSource } from "./useVehicleProductTaskSource.ts";

export function useVehicleProductRestore(live: ReturnType<typeof useAgentWorkspace>, source: TaskReference | undefined,
  sourceState: ReturnType<typeof useVehicleProductTaskSource>, selection: ReturnType<typeof useVehicleProductSelection>,
  generation: ReturnType<typeof useVehicleProductGeneration>, tryOn: ReturnType<typeof useStudioTryOn>) {
  const current = useRef({ selection, generation, tryOn, source, task: live.task });
  useEffect(() => { current.current = { selection, generation, tryOn, source, task: live.task }; });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const value = current.current, ref = value.source, task = value.task;
    if (!live.client || !ref || ref.agent !== "display" || sourceState.status !== "vehicle" || !sourceState.intent || task?.id !== ref.id) return;
    let active = true; const intent = sourceState.intent;
    void (async () => {
      try {
        if (!await value.selection.restore(intent, () => active) || !active) return;
        if (!current.current.tryOn.restoreVehicleProduct(intent.scene)) { current.current.selection.clear(); throw Error("AI_VEHICLE_SOURCE_CHANGED"); }
        if (!current.current.generation.hydrate({ task, intent })) throw Error("AI_VEHICLE_SOURCE_CHANGED");
        setError(null);
      } catch (failure) { if (active) setError(agentWorkspaceError(failure, "read")); }
    })();
    return () => { active = false; };
  }, [live.client, live.task?.id, source?.id, source?.agent, sourceState.status, sourceState.intent]);
  return { pending: !!source && (sourceState.status === "loading" || sourceState.status === "vehicle" && !tryOn.sourceReady),
    error: error ?? sourceState.error, retry() { setError(null); sourceState.retry(); } };
}

export function useVehicleProductDraftRecovery(client: AgentWorkspaceClient | null, binding: string, enabled: boolean,
  selection: ReturnType<typeof useVehicleProductSelection>, generation: ReturnType<typeof useVehicleProductGeneration>, tryOn: ReturnType<typeof useStudioTryOn>) {
  const current = useRef({ selection, generation, tryOn });
  useEffect(() => { current.current = { selection, generation, tryOn }; });
  const [revision, setRevision] = useState(0);
  const [stored, setStored] = useState<{ client: AgentWorkspaceClient | null; binding: string; enabled: boolean; revision: number;
    status: "loading" | "ready" | "error"; error: string | null }>({ client: null, binding: "", enabled: false, revision: 0, status: "loading", error: null });
  const state = stored.client === client && stored.binding === binding && stored.enabled === enabled && stored.revision === revision
    ? stored : { client, binding, enabled, revision, status: "loading" as const, error: null };
  useEffect(() => {
    if (!client || !enabled) return;
    let active = true; const controller = new AbortController(), owner = current.current.selection;
    void (async () => {
      try {
        const page = await client.vehicleProductDrafts(undefined, controller.signal);
        if (!active) return;
        const draft = page.items[0];
        if (draft) {
          const intent = draft.command.body.input;
          if (!await owner.restore(intent, () => active) || !active) throw Error("AI_VEHICLE_SOURCE_CHANGED");
          if (!current.current.tryOn.restoreVehicleProduct(intent.scene)) { current.current.selection.clear(); throw Error("AI_VEHICLE_SOURCE_CHANGED"); }
          await current.current.generation.restore(draft.command);
        }
        if (active) { current.current.generation.acknowledgeRecovery(); setStored({ client, binding, enabled, revision, status: "ready", error: null }); }
      } catch (failure) { if (active) setStored({ client, binding, enabled, revision, status: "error", error: agentWorkspaceError(failure, "read") }); }
    })();
    return () => { active = false; controller.abort(); };
  }, [client, binding, enabled, revision]);
  return { loading: enabled && state.status === "loading", error: enabled && state.status === "error" ? state.error : null,
    retry() { setRevision(value => value + 1); } };
}
