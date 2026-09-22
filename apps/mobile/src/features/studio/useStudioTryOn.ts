import { useEffect, useRef, useState } from "react";
import { agentWorkspaceError, canvasPending, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import type { AgentTask, TaskReference, TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { selectedTryOnItems } from "./tryOnSelection.ts";
import { useTryOnCatalog } from "./useTryOnCatalog.ts";

type Workspace = ReturnType<typeof useAgentWorkspace>;
const itemKey = (items: readonly { source: string; id: string; slot: string | null }[]) =>
  items.map(item => `${item.source}:${item.id}:${item.slot}`).sort().join("|");

/** A result belongs to one person/outfit/scene. Changing a choice must hide stale pixels. */
export function matchesTryOnSelection(task: AgentTask | null, items: readonly TryOnSourceItem[], modelId: string | null, scene: string) {
  return !!task?.tryOn && task.tryOn.modelId === modelId && task.tryOn.scene === scene.trim()
    && itemKey(task.tryOn.items) === itemKey(items);
}

/** Only selection and restoration; all task mutations remain in the existing workspace. */
export function useStudioTryOn(live: Workspace, binding: string, source?: TaskReference) {
  const catalog = useTryOnCatalog(live.client, binding);
  const [chosenModelId, setModelId] = useState<string | null | undefined>();
  const [scene, setScene] = useState<string>(copy.defaultScene);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreRevision, setRestoreRevision] = useState(0);
  const initialized = useRef(false), edited = useRef(false);
  if (chosenModelId === undefined && live.models[0]) setModelId(live.models[0].id);
  const modelId = chosenModelId === undefined ? live.models[0]?.id ?? null : chosenModelId;
  const saved = live.task?.tryOn ?? (live.draft?.command.agent === "display" && "mode" in live.draft.command.body.input ? live.draft.command.body.input : null);
  const sceneDraft = live.draft?.command.agent === "display" && !("mode" in live.draft.command.body.input)
    && live.draft.command.body.input.modelId === null ? live.draft.command.body.input : null;
  // These methods are view-owned closures; use the current functions without restarting in-flight restores on each render.
  const catalogRef = useRef(catalog);
  useEffect(() => { catalogRef.current = catalog; });
  useEffect(() => {
    if (!live.client || live.loading || initialized.current || edited.current) return;
    if (sceneDraft || live.task?.agent === "display" && !live.task.tryOn && source?.agent !== "creative") {
      initialized.current = true; setModelId(null); if (sceneDraft) setScene(sceneDraft.selection.scene); setRestoreError(null); return;
    }
    let active = true;
    const client = live.client;
    if (saved && (source?.agent !== "creative" || live.submissionUnconfirmed || canvasPending(live.task))) {
      void catalogRef.current.restore(saved.items).then(() => {
        if (!active || edited.current) return;
        initialized.current = true; setModelId(saved.modelId); setScene(saved.scene); setRestoreError(null);
      }, error => { if (active && !edited.current) setRestoreError(agentWorkspaceError(error, "read")); });
    } else if (source?.agent === "creative") {
      void client.tryOnSource("work", source.id).then(item => {
        if (!active || edited.current) return;
        selectedTryOnItems([item]);
        catalogRef.current.toggle(item); initialized.current = true; setRestoreError(null);
      }).catch(error => { if (active && !edited.current) setRestoreError(agentWorkspaceError(error, "read")); });
    } else if (!catalog.pages.work.loading && !catalog.pages.work.error) {
      const first = catalog.pages.work.items.find(item => item.slot !== null && item.unavailableReason === null);
      if (first) catalogRef.current.toggle(first);
      initialized.current = true;
    }
    return () => { active = false; };
  }, [live.client, live.loading, live.submissionUnconfirmed, live.task, saved, sceneDraft, source?.agent, source?.id, catalog.pages.work, restoreRevision]);
  const busy = live.loading || live.busy || canvasPending(live.task);
  const disabled = busy || live.submissionUnconfirmed;
  return { catalog, modelId, scene, restoreError, busy, disabled,
    shownTask: canvasPending(live.task) || matchesTryOnSelection(live.task, catalog.selectedItems, modelId, scene) ? live.task : null,
    select(item: TryOnSourceItem) {
      if (disabled) return;
      edited.current = true; setRestoreError(null); catalog.toggle(item);
    },
    selectModel(id: string | null) {
      if (disabled) return;
      edited.current = true; catalog.cancelRestore(); setRestoreError(null); setModelId(id);
    },
    changeScene(value: string) {
      if (disabled) return;
      edited.current = true; catalog.cancelRestore(); setRestoreError(null); setScene(value);
    },
    retryRestore() { setRestoreError(null); setRestoreRevision(value => value + 1); },
  };
}
