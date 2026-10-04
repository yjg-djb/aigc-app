import { useLayoutEffect, useState } from "react";
import { AppState } from "react-native";
import { createAiDesignListController, initialAiDesignListState, type AiDesignListState } from "../../shared/ai/aiDesignListController.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

type Controller = ReturnType<typeof createAiDesignListController>;
type Scope = { readonly controller: Controller; readonly binding: string; readonly active: () => boolean;
  readonly requested: () => boolean; readonly refresh: Controller["refresh"] };

/** Listing is explicit. A closed editor/account scope never reopens through retained callbacks. */
export function useAiDesignList(binding: string | null) {
  const activity = useScreenRequestGate();
  const [scope, setScope] = useState<Scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ binding: string | null; state: AiDesignListState }>({ binding, state: initialAiDesignListState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiDesignListState });
  useLayoutEffect(() => {
    let active = true, requested = false;
    setSnapshot({ binding, state: initialAiDesignListState });
    if (!binding || binding.length < 16) { setScope(null); return () => { active = false; }; }
    const controller = createAiDesignListController({ client: activity.client, binding, currentBinding: () => active ? binding : null });
    // Explicit listing belongs to this committed account/editor scope, including
    // across focus returns. A replacement scope must be explicitly opened again.
    setScope({ controller, binding, active: () => active, requested: () => requested,
      refresh: () => { requested = true; return controller.refresh(); } });
    const unsubscribe = controller.subscribe(() => { if (active) setSnapshot({ binding, state: controller.getState() }); });
    const subscription = AppState.addEventListener("change", next => { if (active && next !== "active") controller.pause(); });
    return () => { active = false; subscription.remove(); unsubscribe(); controller.dispose(); };
  }, [binding, activity.client]);
  useLayoutEffect(() => {
    if (!activity.active) scope?.controller.pause();
    else if (scope?.active() && scope.requested()) void scope.controller.refresh();
  }, [activity.active, scope]);
  const current = () => activity.isActive() && scope?.active() && scope.binding === binding ? scope : null;
  return {
    state: binding && snapshot.binding === binding ? snapshot.state : initialAiDesignListState,
    refresh: () => current()?.refresh(), nextPage: () => current()?.controller.nextPage(),
  };
}
