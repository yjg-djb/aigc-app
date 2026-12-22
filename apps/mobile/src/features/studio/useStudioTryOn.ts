import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { agentWorkspaceError, canvasPending, type useAgentWorkspace } from "../agents/useAgentWorkspace.ts";
import { taskReference, type AgentTask, type DisplaySource, type DisplayVehicleSelection, type TaskReference, type TryOnSourceItem } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { selectedTryOnItems, selectionContains } from "./tryOnSelection.ts";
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
export function useStudioTryOn(live: Workspace, binding: string, source?: TaskReference, options: { autoSelectFirst?: boolean; deferDisplayRestore?: boolean } = {}) {
  const catalog = useTryOnCatalog(live.client, binding);
  const [chosenModelId, setModelId] = useState<string | null | undefined>();
  const [scene, setScene] = useState<string>(copy.defaultScene);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreRevision, setRestoreRevision] = useState(0);
  const [workId, setWorkId] = useState<string | null>(null);
  const [workSubject, setWorkSubject] = useState<"person" | "object" | "vehicle" | "unknown" | null>(null);
  const currentWorkId = useRef<string | null>(null);
  useLayoutEffect(()=>{currentWorkId.current=workId;},[workId]);
  const [vehicle, setVehicle] = useState<DisplayVehicleSelection | null>(null);
  const [restoredWorkDisplay, setRestoredWorkDisplay] = useState(false);
  const [restoredSource, setRestoredSource] = useState<DisplaySource | null>(null);
  const initialized = useRef(false), edited = useRef(false);
  const [sourceReady, setSourceReady] = useState(false);
  if (chosenModelId === undefined && live.models[0]) setModelId(live.models[0].id);
  const modelId = chosenModelId === undefined ? live.models[0]?.id ?? null : chosenModelId;
  const saved = live.task?.tryOn ?? (live.draft?.command.agent === "display" && "mode" in live.draft.command.body.input ? live.draft.command.body.input : null);
  const sceneDraft = live.draft?.command.agent === "display" && !("mode" in live.draft.command.body.input)
    ? live.draft.command.body.input : null;
  // These methods are view-owned closures; use the current functions without restarting in-flight restores on each render.
  const catalogRef = useRef(catalog);
  useEffect(() => { catalogRef.current = catalog; });
  useEffect(() => {
    if (!live.client || live.loading || initialized.current || edited.current) return;
    if (options.deferDisplayRestore && source?.agent) return;
    if (sceneDraft) {
      let active = true;
      // sourceTaskId is the upstream design ID, not an App generation/job ID.
      void live.client.list(sceneDraft.projectId).then(tasks => {
        if (!active || edited.current) return;
        const work = tasks.find(task => task.agent === "creative" && task.design?.taskId === sceneDraft.selection.sourceTaskId);
        if (!work) { setRestoreError(copy.sourceUnavailable); return; }
        initialized.current = true; setSourceReady(true); setModelId(sceneDraft.modelId); setScene(sceneDraft.selection.scene); setWorkId(work.id); setVehicle(sceneDraft.vehicle ?? null); setRestoreError(null);
      }, error => { if (active && !edited.current) setRestoreError(agentWorkspaceError(error, "read")); });
      return () => { active = false; };
    }
    if (live.task?.agent === "display" && !live.task.tryOn && source?.agent !== "creative") {
      let active = true;
      const abort = new AbortController();
      setRestoredWorkDisplay(true);
      void live.client.displaySource(taskReference(live.client.accountId, live.task), abort.signal).then(value => {
        if (!active || edited.current) return;
        initialized.current = true; setSourceReady(true); setRestoredSource(value); setWorkId(value.workId);
        setModelId(value.modelId); setScene(value.scene); setVehicle(value.vehicle ?? null); setRestoreError(null);
      }, error => { if (active && !edited.current) setRestoreError(agentWorkspaceError(error, "read")); });
      return () => { active = false; abort.abort(); };
    }
    let active = true;
    const client = live.client;
    if (saved && (source?.agent !== "creative" || live.submissionUnconfirmed || canvasPending(live.task))) {
      void catalogRef.current.restore(saved.items).then(() => {
        if (!active || edited.current) return;
        initialized.current = true; setSourceReady(true); setModelId(saved.modelId); setScene(saved.scene); setRestoreError(null);
      }, error => { if (active && !edited.current) setRestoreError(agentWorkspaceError(error, "read")); });
    } else if (source?.agent === "creative") {
      const controller = new AbortController();
      void (async () => {
        try {
          const item = await client.tryOnSource("work", source.id, controller.signal);
          if (!active || edited.current) return;
          selectedTryOnItems([item]);
          if (!selectionContains(catalogRef.current.getSelectedItems(), item) && catalogRef.current.toggle(item) !== "add") throw Error("AI_TRY_ON_SELECTION_NOT_READY");
          initialized.current = true; setSourceReady(true); setRestoreError(null);
        } catch (error) {
          if (!active || edited.current) return;
          if (!error || typeof error !== "object" || !("code" in error) || error.code !== "AI_TRY_ON_SLOT_UNAVAILABLE") {
            setRestoreError(agentWorkspaceError(error, "read")); return;
          }
          try {
            const profile = await client.displayProductProfile("work", source.id, controller.signal);
            if (!active || edited.current) return;
            if (profile.selectionRoute !== "single_work") { setRestoreError(copy.profileFailed); return; }
            if (profile.subject === "unknown") { initialized.current = true; setSourceReady(true); setRestoreError(copy.profileUnknown); return; }
            if (profile.subject === "vehicle" || profile.subject === "object") setModelId(null);
            setWorkSubject(profile.subject);
            setWorkId(source.id); initialized.current = true; setSourceReady(true); setRestoreError(null);
          } catch { if (active && !edited.current) setRestoreError(copy.profileFailed); }
        }
      })();
      return () => { active = false; controller.abort(); };
    } else if (!catalog.pages.work.loading && !catalog.pages.work.error) {
      const first = options.autoSelectFirst !== false ? catalog.pages.work.items.find(item => item.slot !== null && item.unavailableReason === null) : undefined;
      if (first) catalogRef.current.toggle(first);
      else if (options.autoSelectFirst !== false) setWorkId(catalog.pages.work.items.find(item => item.unavailableReason === "AI_TRY_ON_SLOT_UNAVAILABLE")?.id ?? null);
      initialized.current = true; setSourceReady(true);
    }
    return () => { active = false; };
  }, [live.client, live.loading, live.submissionUnconfirmed, live.task, saved, sceneDraft, source?.agent, source?.id, catalog.pages.work, restoreRevision, options.autoSelectFirst, options.deferDisplayRestore]);
  const busy = live.loading || live.busy || canvasPending(live.task);
  const disabled = busy || live.submissionUnconfirmed || !live.client;
  const disabledRef = useRef(disabled);
  useLayoutEffect(() => { disabledRef.current = disabled; }, [disabled]);
  const sourceUnresolved = !sourceReady && !sceneDraft
    && live.task?.agent === "display" && !live.task.tryOn && source?.agent !== "creative";
  return { catalog, modelId, scene, workId, workSubject, vehicle, restoredSource, sourceReady, sourceUnresolved, singleWork: workId !== null || restoredWorkDisplay, restoreError, busy, disabled,
    restoreWearable(model: string | null, restoredScene: string) {
      if (initialized.current || edited.current) return false;
      initialized.current = true; setSourceReady(true); setModelId(model); setScene(restoredScene); setRestoreError(null); return true;
    },
    restoreWearableDraft(model: string, restoredScene: string) {
      if (edited.current) return false;
      initialized.current = true; setSourceReady(true); setModelId(model); setScene(restoredScene); setRestoreError(null); return true;
    },
    restoreVehicleProduct(restoredScene: string) {
      if (edited.current) return false;
      initialized.current = true; setSourceReady(true); setModelId(null); setScene(restoredScene); setRestoreError(null); return true;
    },
    resetWearableRestore() { if (!edited.current) { initialized.current = false; setSourceReady(false); } },
    shownTask: canvasPending(live.task) || matchesTryOnSelection(live.task, catalog.selectedItems, modelId, scene) ? live.task : null,
    select(item: TryOnSourceItem) {
      if (disabled) return "inactive" as const;
      const result = catalog.toggle(item);
      if (result !== "add" && result !== "remove") return result;
      edited.current = true; setSourceReady(true); setRestoredWorkDisplay(false); setWorkId(null); setVehicle(null); setRestoreError(null);
      return result;
    },
    replace(item: TryOnSourceItem, expectedVersion: number) {
      if (disabledRef.current) return "inactive" as const;
      const result = catalog.replace(item, expectedVersion);
      if (result !== "replaced") return result;
      edited.current = true; setSourceReady(true); setRestoredWorkDisplay(false); setWorkId(null); setVehicle(null); setRestoreError(null);
      return result;
    },
    clearWork() {
      if (disabled) return;
      currentWorkId.current=null;
      edited.current = true; setSourceReady(true); catalog.cancelRestore(); setWorkId(null); setWorkSubject(null); setVehicle(null); setRestoredWorkDisplay(false); setRestoredSource(null); setRestoreError(null);
    },
    restoreWorkState(nextWorkId: string | null, nextModelId: string | null, nextVehicle: DisplayVehicleSelection | null, nextSubject: "person" | "object" | "vehicle" | "unknown" | null = null) {
      if (disabledRef.current) return false;
      currentWorkId.current = nextWorkId;
      edited.current = true; setSourceReady(true); catalog.cancelRestore(); setRestoreError(null);
      setRestoredWorkDisplay(false); setRestoredSource(null);
      setWorkId(nextWorkId); setWorkSubject(nextWorkId ? nextSubject : null); setModelId(nextModelId); setVehicle(nextVehicle);
      return true;
    },
    selectWork(id: string, subject: "person" | "object" | "vehicle" | "unknown" | null = null) {
      if (disabled) return;
      currentWorkId.current=id;
      edited.current = true; setSourceReady(true); catalog.cancelRestore(); setRestoreError(null); setVehicle(null); setWorkSubject(subject); setWorkId(id);
    },
    replaceWithWork(id:string, expectedWork:string|null, expectedVersion:number, subject: "person" | "object" | "vehicle" | "unknown" | null = null) {
      if(disabledRef.current||currentWorkId.current!==expectedWork||catalog.selectionVersion()!==expectedVersion)return false;
      catalog.clear();currentWorkId.current=id;
      edited.current=true;setSourceReady(true);catalog.cancelRestore();setRestoreError(null);setVehicle(null);
      setRestoredWorkDisplay(false);setRestoredSource(null);setWorkSubject(subject);setWorkId(id);return true;
    },
    replaceWorkWithItem(item:TryOnSourceItem, expectedWork:string, expectedVersion:number) {
      if(disabledRef.current||currentWorkId.current!==expectedWork||catalog.selectionVersion()!==expectedVersion||catalog.getSelectedItems().length)return false;
      if(catalog.toggle(item)!=="add")return false;
      currentWorkId.current=null;edited.current=true;setSourceReady(true);catalog.cancelRestore();setRestoreError(null);
      setVehicle(null);setRestoredWorkDisplay(false);setRestoredSource(null);setWorkSubject(null);setWorkId(null);return true;
    },
    selectVehicle(value:DisplayVehicleSelection|null) {
      if(disabled||!workId)return;
      edited.current=true;setVehicle(value);setRestoreError(null);
    },
    selectModel(id: string | null) {
      if (disabled) return;
      edited.current = true; setSourceReady(true); catalog.cancelRestore(); setRestoreError(null); setVehicle(null); setModelId(id);
    },
    changeScene(value: string) {
      if (disabled) return;
      edited.current = true; setSourceReady(true); catalog.cancelRestore(); setRestoreError(null); setScene(value);
    },
    reconcileWork(id: string, revoked: boolean) {
      edited.current = true; setSourceReady(true); catalog.reconcileWork(id, revoked); setRestoreError(null);
      if (workId === id || restoredSource?.workId === id) {
        currentWorkId.current=null;
        setWorkId(null); setVehicle(null); setRestoredWorkDisplay(false); setRestoredSource(null);
      }
    },
    retryRestore() { initialized.current = false; setRestoreError(null); setRestoreRevision(value => value + 1); },
  };
}
