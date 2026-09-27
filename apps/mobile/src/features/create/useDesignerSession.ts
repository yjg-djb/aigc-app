import { useLayoutEffect, useState, useSyncExternalStore } from "react";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { createDesignerClient, type DesignerTemplate } from "../../shared/ai/designerClient/index.ts";
import { createDesignerSessionController, type DesignerSnapshot } from "./designerSessionController.ts";

const hidden: DesignerSnapshot = { session: null, loading: false, busy: false, error: null, uncertain: false, draft: "", attributes: {}, generationTaskId: null, outgoingMessage: null };

/** Per-mount account namespace. Leaving a template stops its observation, never submits work. */
export function useDesignerSession(binding: string, template: DesignerTemplate, enabled: boolean) {
  const { active, revision, client, isActive } = useScreenRequestGate(enabled);
  const [namespace, setNamespace] = useState<{ binding: string; controllers: Readonly<Record<string, ReturnType<typeof createDesignerSessionController>>> }>(() => ({ binding, controllers: {} }));
  const identity = `${template.id}:${template.productId ?? ""}`;
  let controller = namespace.binding === binding ? namespace.controllers[identity] : undefined;
  if (!controller) {
    controller = createDesignerSessionController(binding, { id: template.id, title: template.title, productType: template.productType,
      ...(template.productId ? { productId: template.productId } : {}) }, {});
    setNamespace({ binding, controllers: { ...(namespace.binding === binding ? namespace.controllers : {}), [identity]: controller } });
  }
  const current = controller;
  const state = useSyncExternalStore(current.subscribe, current.snapshot);
  useLayoutEffect(() => {
    if (!active) return;
    let ownsLease = true;
    const fence = () => { if (!ownsLease || !isActive()) throw Error("DESIGNER_SCREEN_INACTIVE"); };
    current.activate(createDesignerClient({ requestWithMetadata: (path, options) => client.requestWithMetadata(path,
      { ...options, expectedSessionBinding: binding }) }, fence));
    return () => { ownsLease = false; current.suspend(); };
  }, [binding, current, active, revision, client, isActive]);
  return { ...(active ? state : { ...hidden, draft: state.draft, attributes: state.attributes }), active,
    // Observation pauses on blur; its workspace identity must not become a new
    // "no-project" scope and erase the selected task/uncertain command.
    workspaceProjectId: state.session?.projectId, workspaceTaskId: state.generationTaskId ?? undefined,
    workspaceRevision: state.session?.latestGeneration?.sessionVersion,
    setDraft: current.setDraft, setAttributes: current.setAttributes, submit: current.submit, refresh: current.refresh };
}
