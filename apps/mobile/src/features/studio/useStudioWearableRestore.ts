import { useEffect, useRef, useState } from "react";
import { agentWorkspaceError, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import { aiCanvasCopy } from "../../shared/messages/aiCanvas.ts";
import type { TaskReference } from "../../shared/ai/agentClient/index.ts";
import type { useWearableCatalog } from "./useWearableCatalog.ts";
import type { useWearableGeneration } from "./useWearableGeneration.ts";
import type { useWearableTaskSource } from "./useWearableTaskSource.ts";
import type { useStudioTryOn } from "./useStudioTryOn.ts";

/** Restores authoritative source IDs and their parent before making any pixels visible. */
export function useStudioWearableRestore(live: ReturnType<typeof useAgentWorkspace>, source: TaskReference | undefined,
  sourceState: ReturnType<typeof useWearableTaskSource>, catalog: ReturnType<typeof useWearableCatalog>,
  wearable: ReturnType<typeof useWearableGeneration>, tryOn: ReturnType<typeof useStudioTryOn>) {
  const current = useRef({ catalog, wearable, tryOn, source, task: live.task });
  useEffect(() => { current.current = { catalog, wearable, tryOn, source, task: live.task }; });
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const value = current.current, ref = value.source, task = value.task, owner = value.catalog;
    if (!live.client || !ref || ref.agent !== "display" || sourceState.status !== "wearable"
      || !sourceState.intent || task?.id !== ref.id) return;
    let active = true; const controller = new AbortController(), client = live.client, intent = sourceState.intent;
    void (async () => {
      try {
        let parent = null;
        if (intent.overallGenerationId) {
          const parentRef = { ...ref, id: intent.overallGenerationId };
          const [parentTask, parentSource] = await Promise.all([client.get(parentRef, controller.signal), client.wearableTaskSource(parentRef, controller.signal)]);
          parent = { task: parentTask, intent: parentSource.intent };
        }
        const items = await owner.restore(intent.items);
        if (!active || !current.current.tryOn.restoreWearable(intent.modelId, intent.scene)) return;
        if (!current.current.wearable.hydrate({ task, intent }, parent, items)) throw Error("AI_WEARABLE_SOURCE_CHANGED");
        setError(null);
      } catch (failure) { if (active) { current.current.tryOn.resetWearableRestore(); setError(agentWorkspaceError(failure, "read")); } }
    })();
    return () => { active = false; controller.abort(); owner.cancelRestore(); };
  }, [live.client, live.task?.id, source?.id, source?.agent, sourceState.status, sourceState.intent]);
  useEffect(() => {
    if (!live.client || live.loading || source?.agent !== "creative" || sourceState.status !== "wearable" || !sourceState.item?.slot) return;
    let active = true; const owner = current.current.catalog, item = sourceState.item;
    void (async () => {
      try {
        await owner.restore([{ source: "work", id: item.id, slot: item.slot! }]);
        if (active) current.current.tryOn.restoreWearable(current.current.tryOn.modelId, aiCanvasCopy.defaultScene);
      } catch (failure) { if (active) setError(agentWorkspaceError(failure, "read")); }
    })();
    return () => { active = false; owner.cancelRestore(); };
  }, [live.client, live.loading, source?.id, source?.agent, sourceState.status, sourceState.item]);
  return { pending: !!source && (sourceState.status === "loading" || sourceState.status === "wearable" && !tryOn.sourceReady),
    error: error ?? sourceState.error, retry() { setError(null); sourceState.retry(); } };
}
