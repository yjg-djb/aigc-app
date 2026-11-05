import { useLayoutEffect, useRef, useState } from "react";
import type { DisplayProductProfile, TryOnSource } from "../../shared/ai/agentClient/index.ts";
import type { AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";

type Result = { status: "ready"; profile: DisplayProductProfile; revision: number } | { status: "failed" } | { status: "cancelled" };

/** A recommendation is only valid in the screen and authenticated-client lease that requested it. */
export function useDisplayRecommendation(client: AgentWorkspaceClient | null, active: boolean) {
  const [loading, setLoading] = useState(false);
  const lease = useRef<{ active: boolean; client: AgentWorkspaceClient | null; revision: number; controller: AbortController | null }>({ active: false, client: null, revision: 0, controller: null });
  useLayoutEffect(() => {
    const current = lease.current;
    current.client = client; current.active = active && !!client;
    if (!current.active) setLoading(false);
    return () => { current.active = false; current.revision++; current.controller?.abort(); current.controller = null; };
  }, [client, active]);
  async function read(source: TryOnSource, id: string): Promise<Result> {
    const current = lease.current, owner = current.client;
    if (!current.active || !owner || current.controller) return { status: "cancelled" };
    const controller = new AbortController(), revision = ++current.revision;
    current.controller = controller; setLoading(true);
    try {
      const profile = await owner.displayProductProfile(source, id, controller.signal);
      return current.active && current.client === owner && current.revision === revision ? { status: "ready", profile, revision } : { status: "cancelled" };
    } catch {
      return current.active && current.client === owner && current.revision === revision ? { status: "failed" } : { status: "cancelled" };
    } finally {
      if (current.revision === revision) { current.controller = null; if (current.active) setLoading(false); }
    }
  }
  function isCurrent(revision: number) { const current = lease.current; return current.active && current.revision === revision; }
  function isActive() { return lease.current.active; }
  function busy() { return lease.current.controller !== null; }
  return { loading, read, isCurrent, isActive, busy };
}
