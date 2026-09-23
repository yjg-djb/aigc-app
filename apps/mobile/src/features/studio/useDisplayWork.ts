import { useLayoutEffect, useState } from "react";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import { agentWorkspaceError, type AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import { sceneWorks } from "./StudioSceneSources.tsx";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas.ts";

/** A visible non-garment card may be outside the first history page. Read only its owned task. */
export function useDisplayWork(client: AgentWorkspaceClient | null, id: string | undefined, known?: AgentTask) {
  const [revision, setRevision] = useState(0);
  const [value, setValue] = useState<{ client: AgentWorkspaceClient; id: string; revision: number; task?: AgentTask; error?: string } | null>(null);
  const current = value?.client === client && value.id === id && value.revision === revision ? value : null;
  const ready = known && sceneWorks([known])[0];
  useLayoutEffect(() => {
    if (!client || !id || ready) return;
    const abort = new AbortController(); let active = true;
    void client.getOwnedTask(id, abort.signal).then(task => {
      if (active) setValue({ client, id, revision, ...(sceneWorks([task]).length ? { task } : { error: aiCanvasCopy.sourceUnavailable }) });
    }, error => { if (active) setValue({ client, id, revision, error: agentWorkspaceError(error, "read") }); });
    return () => { active = false; abort.abort(); };
  }, [client, id, ready, revision]);
  return { task: ready ?? current?.task, error: current?.error, loading: !!client && !!id && !ready && !current,
    retry: () => setRevision(count => count + 1) };
}
