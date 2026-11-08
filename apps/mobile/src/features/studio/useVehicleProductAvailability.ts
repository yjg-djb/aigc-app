import { useEffect, useState } from "react";
import { agentWorkspaceError, type AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

type State = { client: AgentWorkspaceClient | null; binding: string; active: boolean;
  status: "loading" | "available" | "legacy" | "error"; error: string | null };
export function useVehicleProductAvailability(client: AgentWorkspaceClient | null, binding: string, active: boolean) {
  const blank = (): State => ({ client, binding, active, status: "loading", error: null });
  const [stored, setStored] = useState<State>(blank), [revision, setRevision] = useState(0);
  const state = stored.client === client && stored.binding === binding && stored.active === active ? stored : blank();
  useEffect(() => {
    if (!client || !active) return;
    const controller = new AbortController(); let live = true;
    void client.vehicleProductAvailability(controller.signal).then(() => {
      if (live) setStored({ client, binding, active, status: "available", error: null });
    }, error => {
      if (!live) return;
      const failure = error && typeof error === "object" ? error as { status?: unknown } : {};
      setStored({ client, binding, active, status: failure.status === 404 ? "legacy" : "error",
        error: failure.status === 404 ? null : agentWorkspaceError(error, "read") });
    });
    return () => { live = false; controller.abort(); };
  }, [client, binding, active, revision]);
  return { ...state, retry() { setStored(blank()); setRevision(value => value + 1); } };
}
