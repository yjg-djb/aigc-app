import { useLayoutEffect, useState } from "react";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceError, type AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { sceneWorks } from "./StudioSceneSources.tsx";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas.ts";

/** A visible non-garment card may be outside the first history page. Read its existing confirmation; cached task history is not proof of a save. */
export function useDisplayWork(client: AgentWorkspaceClient | null, id: string | undefined, _known?: AgentTask) {
  // Retain the existing caller signature, but cached history cannot authorize a saved work.
  void _known;
  const [revision, setRevision] = useState(0);
  const [value, setValue] = useState<{ client: AgentWorkspaceClient; id: string; revision: number; task?: AgentTask; error?: string } | null>(null);
  const current = value?.client === client && value.id === id && value.revision === revision ? value : null;
  const ready = current?.task;
  useLayoutEffect(() => {
    if (!client || !id) return;
    const abort = new AbortController(); let active = true;
    // Start after the commit: the parent screen reopens the client's request gate in its own layout effect, which
    // runs after this child's (cards read too early and failed on iOS 33, 2026-11-10).
    void Promise.resolve().then(() => active ? client.getConfirmedWork(id, abort.signal, { recent: true }) : null).then(read => {
      if (active && read) setValue({ client, id, revision, ...(sceneWorks([read.item]).length ? { task: read.item } : { error: aiCanvasCopy.sourceUnavailable }) });
    }, error => { if (active) setValue({ client, id, revision, error: agentWorkspaceError(error, "read") }); });
    return () => { active = false; abort.abort(); };
  }, [client, id, revision]);
  return { task: ready, error: current?.error, loading: !!client && !!id && !ready && !current,
    retry: () => setRevision(count => count + 1) };
}
