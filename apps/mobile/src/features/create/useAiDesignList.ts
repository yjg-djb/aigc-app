import { useLayoutEffect, useState } from "react";
import { AppState } from "react-native";
import { createAiDesignListController, initialAiDesignListState, type AiDesignListState } from "../../shared/ai/aiDesignListController.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";

type Scope = { readonly controller: ReturnType<typeof createAiDesignListController>; readonly binding: string; readonly active: () => boolean };

/** Listing is explicit. A closed editor/account scope never reopens through retained callbacks. */
export function useAiDesignList(binding: string | null) {
  const [scope, setScope] = useState<Scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ binding: string | null; state: AiDesignListState }>({ binding, state: initialAiDesignListState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiDesignListState });
  useLayoutEffect(() => {
    let active = true;
    setSnapshot({ binding, state: initialAiDesignListState });
    if (!binding || binding.length < 16) { setScope(null); return () => { active = false; }; }
    const controller = createAiDesignListController({ client: mobileApi, binding, currentBinding: () => active ? binding : null });
    setScope({ controller, binding, active: () => active });
    const unsubscribe = controller.subscribe(() => { if (active) setSnapshot({ binding, state: controller.getState() }); });
    const activity = AppState.addEventListener("change", next => { if (active && next !== "active") controller.pause(); });
    return () => { active = false; activity.remove(); unsubscribe(); controller.dispose(); };
  }, [binding]);
  const current = () => scope?.active() && scope.binding === binding ? scope.controller : null;
  return {
    state: binding && snapshot.binding === binding ? snapshot.state : initialAiDesignListState,
    refresh: () => current()?.refresh(), nextPage: () => current()?.nextPage(),
  };
}
