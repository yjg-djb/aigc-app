import { useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiDesignListController, initialAiDesignListState, type AiDesignListState } from "../../shared/ai/aiDesignListController.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

type Scope = { readonly controller: ReturnType<typeof createAiDesignListController>; readonly binding: string; readonly active: () => boolean };

/** Listing is explicit. A closed editor/account scope never reopens through retained callbacks. */
export function useAiDesignList(binding: string | null) {
  const activity = useScreenRequestGate();
  const requested = useRef(false);
  const [scope, setScope] = useState<Scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ binding: string | null; state: AiDesignListState }>({ binding, state: initialAiDesignListState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiDesignListState });
  useLayoutEffect(() => {
    let active = true;
    setSnapshot({ binding, state: initialAiDesignListState });
    if (!binding || binding.length < 16) { setScope(null); return () => { active = false; }; }
    const controller = createAiDesignListController({ client: activity.client, binding, currentBinding: () => active ? binding : null });
    setScope({ controller, binding, active: () => active });
    const unsubscribe = controller.subscribe(() => { if (active) setSnapshot({ binding, state: controller.getState() }); });
    const subscription = AppState.addEventListener("change", next => { if (active && next !== "active") controller.pause(); });
    return () => { active = false; subscription.remove(); unsubscribe(); controller.dispose(); };
  }, [binding, activity.client]);
  useLayoutEffect(() => {
    if (!activity.active) scope?.controller.pause();
    else if (requested.current && scope?.active()) void scope.controller.refresh();
  }, [activity.active, scope]);
  const current = () => activity.isActive() && scope?.active() && scope.binding === binding ? scope.controller : null;
  return {
    state: binding && snapshot.binding === binding ? snapshot.state : initialAiDesignListState,
    refresh: () => { requested.current = true; return current()?.refresh(); }, nextPage: () => current()?.nextPage(),
  };
}
