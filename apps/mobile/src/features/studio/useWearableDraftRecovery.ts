import { useEffect, useRef, useState } from "react";
import { agentWorkspaceError, type AgentWorkspaceClient } from "../agents/useAgentWorkspace.ts";
import type { useWearableCatalog } from "./useWearableCatalog.ts";
import type { useWearableGeneration } from "./useWearableGeneration.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";

/** Recover an unfinished command before allowing another paid submission. */
export function useWearableDraftRecovery(client: AgentWorkspaceClient | null, binding: string, enabled: boolean,
  catalog: ReturnType<typeof useWearableCatalog>, generation: ReturnType<typeof useWearableGeneration>, tryOn: ReturnType<typeof useStudioTryOn>) {
  const current = useRef({ catalog, generation, tryOn });
  useEffect(() => { current.current = { catalog, generation, tryOn }; });
  const [revision, setRevision] = useState(0);
  const [stored, setStored] = useState<{ client: AgentWorkspaceClient | null; binding: string; enabled: boolean; revision: number;
    status: "loading" | "ready" | "error"; error: string | null }>({ client: null, binding: "", enabled: false, revision: 0, status: "loading", error: null });
  const state = stored.client === client && stored.binding === binding && stored.enabled === enabled && stored.revision === revision
    ? stored : { client, binding, enabled, revision, status: "loading" as const, error: null };
  useEffect(() => {
    if (!client || !enabled) return;
    let active = true; const controller = new AbortController(), owner = current.current.catalog;
    void (async () => {
      try {
        const page = await client.wearableDrafts(undefined, controller.signal);
        if (!active) return;
        const draft = page.items[0];
        if (draft) {
          const intent = draft.command.body.input;
          let parent = null;
          if (intent.overallGenerationId) {
            const ref = { version: 1 as const, accountId: client.accountId, agent: "display" as const,
              projectId: intent.projectId, id: intent.overallGenerationId };
            const [task, source] = await Promise.all([client.get(ref, controller.signal), client.wearableTaskSource(ref, controller.signal)]);
            parent = { task, intent: source.intent };
          }
          const items = await owner.restore(intent.items);
          if (!active) return;
          if (!current.current.tryOn.restoreWearableDraft(intent.modelId, intent.scene)) throw Error("AI_WEARABLE_SOURCE_CHANGED");
          if (parent && !current.current.generation.hydrate(parent, null, items)) throw Error("AI_WEARABLE_ANCHOR_CHANGED");
          await current.current.generation.restore(draft.command);
        }
        if (active) { current.current.generation.acknowledgeRecovery(); setStored({ client, binding, enabled, revision, status: "ready", error: null }); }
      } catch (failure) {
        if (active) setStored({ client, binding, enabled, revision, status: "error", error: agentWorkspaceError(failure, "read") });
      }
    })();
    return () => { active = false; controller.abort(); owner.cancelRestore(); };
  }, [client, binding, enabled, revision]);
  return { loading: enabled && state.status === "loading", error: enabled && state.status === "error" ? state.error : null,
    retry() { setRevision(value => value + 1); } };
}
