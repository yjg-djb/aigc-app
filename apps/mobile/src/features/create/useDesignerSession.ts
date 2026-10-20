import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import type { DesignerDraftWorkspace } from "./designerDraftWorkspace.ts";

type Owner = { readonly workspace: DesignerDraftWorkspace; readonly enabled: boolean; active: boolean };

// Local to one mounted view. A cached snapshot publishes commit ownership
// synchronously, so editing does not wait for draft restoration or network work.
function createOwnerStore() {
  let owner: Owner | null = null;
  const listeners = new Set<() => void>();
  return {
    snapshot: () => owner,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    connect(workspace: DesignerDraftWorkspace, enabled: boolean) {
      const current: Owner = { workspace, enabled, active: true };
      owner = current; listeners.forEach(listener => listener());
      return () => {
        current.active = false;
        if (owner === current) { owner = null; listeners.forEach(listener => listener()); }
      };
    },
  };
}

export function useDesignerSession(workspace: DesignerDraftWorkspace, enabled: boolean) {
  const visible = useScreenActivity(), active = visible && enabled;
  const current = workspace.controller;
  const [owners] = useState(createOwnerStore);
  const owner = useSyncExternalStore(owners.subscribe, owners.snapshot);
  const state = useSyncExternalStore(current.subscribe, current.snapshot);
  const persistence = useSyncExternalStore(workspace.subscribe, workspace.snapshot);
  useLayoutEffect(() => {
    if (visible) return owners.connect(workspace, enabled);
  }, [owners, workspace, enabled, visible]);
  useLayoutEffect(() => {
    if (!active) return;
    let owned = true;
    void workspace.initialize().then(() => { if (owned) current.activate(workspace.client); }).catch(() => { /* surfaced by persistence.error */ });
    return () => { owned = false; void workspace.flush(); current.suspend(); };
  }, [workspace, current, active]);
  // The workspace intentionally survives navigation. Its UI callbacks belong to
  // one committed visit, not every later visit that reuses the same controller.
  const owned = () => visible && owner?.active === true && owner.workspace === workspace && owner.enabled === enabled;
  return { ...state, active, draftError: persistence.error, savingDraft: persistence.saving,
    workspaceProjectId: state.session?.projectId, workspaceTaskId: state.generationTaskId ?? undefined,
    workspaceRevision: state.session?.latestGeneration?.sessionVersion,
    setDraft: (draft: Parameters<typeof current.setDraft>[0]) => { if (owned()) current.setDraft(draft); },
    setAttributes: (attributes: Parameters<typeof current.setAttributes>[0]) => { if (owned()) current.setAttributes(attributes); },
    submit: (...args: Parameters<typeof current.submit>) => active && owned() ? current.submit(...args) : Promise.resolve(),
    chooseConcept: (...args: Parameters<typeof current.chooseConcept>) => active && owned() ? current.chooseConcept(...args) : Promise.resolve(),
    refresh: async () => {
      if (!active || !owned()) return;
      const ready = workspace.initialized();
      try { await workspace.initialize(); } catch { return; } // initialize exposes the failure through draftError.
      if (!owned()) return;
      if (!ready) current.activate(workspace.client); else await current.refresh();
      if (owned()) await workspace.flush();
    },
  };
}
