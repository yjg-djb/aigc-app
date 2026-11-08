import { useEffect, useRef, useState } from "react";
import type { AgentTask } from "../../shared/ai/agentClient";
import { agentWorkspaceError, type AgentWorkspaceClient } from "../agents/useAgentWorkspace";

type DraftClient = Pick<AgentWorkspaceClient, "history">;
type PageState = { client: DraftClient | null; items: readonly AgentTask[]; nextAfter: string | null; loading: boolean; error: string | null };
const initial = (client: DraftClient | null): PageState => ({ client, items: [], nextAfter: null, loading: !!client, error: null });
export function useStudioDrafts(client: DraftClient | null) {
  const [request, setRequest] = useState<{ client?: DraftClient; after?: string; revision: number }>({ revision: 0 });
  const [stored, setStored] = useState<PageState>(() => initial(client));
  const state = stored.client === client ? stored : initial(client);
  const lease = useRef<{ active: boolean; busy: boolean; client: DraftClient } | null>(null);
  useEffect(() => {
    if (!client) return;
    const owner = { active: true, busy: true, client }, abort = new AbortController(); lease.current = owner;
    const after = request.client === client ? request.after : undefined;
    void client.history({ ...(after ? { after } : {}) }, abort.signal).then(page => {
      if (!owner.active) return;
      owner.busy = false;
      setStored(previous => {
        const items = new Map((after && previous.client === client ? previous.items : []).map(task => [task.id, task]));
        for (const task of page.items) if (task.agent === "display" && ["queued", "processing", "delivering", "needs_review", "completed", "unavailable"].includes(task.state)) items.set(task.id, task);
        return { client, items: [...items.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), nextAfter: page.nextAfter, loading: false, error: null };
      });
    }, error => {
      if (!owner.active) return;
      owner.busy = false;
      setStored(previous => ({ ...(previous.client === client ? previous : initial(client)), loading: false, error: agentWorkspaceError(error, "read") }));
    });
    return () => { owner.active = false; abort.abort(); };
  }, [client, request]);
  const load = (after?: string) => {
    const owner = lease.current;
    if (!owner?.active || owner.busy || owner.client !== client) return;
    owner.busy = true;
    setStored(previous => ({ ...previous, loading: true, error: null }));
    setRequest(previous => ({ client: owner.client, after, revision: previous.revision + 1 }));
  };
  return { ...state, more: () => { if (state.nextAfter) load(state.nextAfter); }, retry: () => load(request.client === client ? request.after : undefined) };
}
