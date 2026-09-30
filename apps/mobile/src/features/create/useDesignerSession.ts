import { useLayoutEffect, useSyncExternalStore } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import type { DesignerDraftWorkspace } from "./designerDraftWorkspace.ts";

export function useDesignerSession(workspace: DesignerDraftWorkspace, enabled: boolean) {
  const active = useScreenActivity() && enabled;
  const current = workspace.controller;
  const state = useSyncExternalStore(current.subscribe, current.snapshot);
  const persistence = useSyncExternalStore(workspace.subscribe, workspace.snapshot);
  useLayoutEffect(() => {
    if (!active) return;
    let owned = true;
    void workspace.initialize().then(() => { if (owned) current.activate(workspace.client); }).catch(() => { /* surfaced by persistence.error */ });
    return () => { owned = false; void workspace.flush(); current.suspend(); };
  }, [workspace, current, active]);
  return { ...state, active, draftError: persistence.error, savingDraft: persistence.saving,
    workspaceProjectId: state.session?.projectId, workspaceTaskId: state.generationTaskId ?? undefined,
    workspaceRevision: state.session?.latestGeneration?.sessionVersion,
    setDraft: current.setDraft, setAttributes: current.setAttributes, submit: current.submit,
    refresh: async () => {
      const ready = workspace.initialized();
      try { await workspace.initialize(); } catch { return; } // initialize exposes the failure through draftError.
      if (active) { if (!ready) current.activate(workspace.client); else await current.refresh(); await workspace.flush(); }
    },
  };
}
