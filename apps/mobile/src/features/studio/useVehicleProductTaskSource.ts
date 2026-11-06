import { useEffect, useState } from "react";
import { agentWorkspaceError, type AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { TaskReference, VehicleProductInput } from "../../shared/ai/agentClient/index.ts";

type State = { readonly key: string; readonly status: "none" | "loading" | "legacy" | "vehicle" | "error";
  readonly intent: VehicleProductInput | null; readonly error: string | null };
export function useVehicleProductTaskSource(client: AgentWorkspaceClient | null, binding: string, source: TaskReference | undefined,
  availability: "loading" | "available" | "legacy" | "error") {
  const key = `${binding}:${source?.agent ?? ""}:${source?.id ?? ""}:${availability}`;
  const [stored, setStored] = useState<State>({ key: "", status: "none", intent: null, error: null }), [revision, setRevision] = useState(0);
  const needsRead = source?.agent === "display";
  const fallback: State = { key, status: !needsRead ? "none" : availability === "legacy" ? "legacy" : "loading", intent: null, error: null };
  const state = stored.key === key ? stored : fallback;
  useEffect(() => {
    if (!client || !source || source.agent !== "display" || availability === "loading" || availability === "legacy") return;
    let active = true; const controller = new AbortController();
    void client.vehicleProductTaskSource(source, controller.signal).then(value => {
      if (active) setStored({ key, status: "vehicle", intent: value.intent, error: null });
    }, error => {
      if (!active) return;
      const failure = error && typeof error === "object" ? error as { status?: unknown } : {};
      setStored({ key, status: failure.status === 404 ? "legacy" : "error", intent: null,
        error: failure.status === 404 ? null : agentWorkspaceError(error, "read") });
    });
    return () => { active = false; controller.abort(); };
  }, [client, binding, source, availability, key, revision]);
  return { ...state, retry() { setStored({ key, status: "loading", intent: null, error: null }); setRevision(value => value + 1); } };
}
