import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import { createAiPrivateResultController, initialPrivateResultState, type AiPrivateResultState } from "../../shared/ai/aiPrivateResultController.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";

type Scope = { readonly binding: string; readonly id: string;
  readonly controller: ReturnType<typeof createAiPrivateResultController>; readonly active: () => boolean };
type Snapshot = { readonly scope: Scope | null; readonly state: AiPrivateResultState };
const initialSnapshot: Snapshot = { scope: null, state: initialPrivateResultState };

/** Local subscription adapter; controller creation and observation start only after commit. */
function createPrivateResultStore(binding: string, id: string) {
  let snapshot = initialSnapshot, current: Scope | null = null;
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    isCurrent: (scope: Scope) => current === scope && scope.active(),
    pause: () => current?.controller.pause(),
    connect() {
      let active = true;
      const controller = createAiPrivateResultController({ client: mobileApi, generationId: id, sessionBinding: binding, currentSessionBinding: () => active ? binding : null });
      const scope: Scope = { binding, id, controller, active: () => active };
      current = scope;
      const publish = () => {
        if (!active || current !== scope) return;
        snapshot = { scope, state: controller.getState() };
        notify();
      };
      const unsubscribe = controller.subscribe(publish);
      publish();
      const activity = AppState.addEventListener("change", next => { if (next !== "active") controller.pause(); });
      return () => {
        active = false;
        activity.remove(); unsubscribe(); controller.dispose();
        if (current === scope) { current = null; snapshot = initialSnapshot; notify(); }
      };
    },
  };
}

export function useAiPrivateResult(binding: string, id: string) {
  const focused = useScreenActivity();
  const visible = useRef(focused);
  const store = useMemo(() => createPrivateResultStore(binding, id), [binding, id]);
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  useLayoutEffect(() => store.connect(), [store]);
  useLayoutEffect(() => {
    visible.current = focused;
    if (!focused) store.pause();
    // Private previews require another explicit load after returning.
    return () => { visible.current = false; };
  }, [focused, store]);
  // Events keep the controller that produced their committed snapshot, even if
  // the same account/result strings later return with a replacement controller.
  const scope = snapshot.scope?.binding === binding && snapshot.scope.id === id && snapshot.scope.active() ? snapshot.scope : null;
  const current = () => focused && scope && store.isCurrent(scope) && visible.current && AppState.currentState === "active" ? scope.controller : null;
  return {
    canLoad: Boolean(focused && scope),
    state: focused && scope ? snapshot.state : initialPrivateResultState,
    load: () => { void current()?.load(); }, remove: () => { void current()?.remove(); },
    askRemoval: () => current()?.askRemoval(), cancelRemoval: () => current()?.cancelRemoval(),
    imageFailed: () => {
      const controller = current();
      if (snapshot.state.phase === "ready" && controller?.getState() === snapshot.state) controller.imageFailed();
    },
  };
}
