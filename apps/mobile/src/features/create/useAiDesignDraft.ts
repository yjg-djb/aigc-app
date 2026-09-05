import { useLayoutEffect, useState } from "react";
import { AppState } from "react-native";
import { createAiDesignDraftController } from "../../shared/ai/aiDesignDraftController.ts";
import { initialAiDesignDraftState, type AiDesignDraftState } from "../../shared/ai/aiDesignDraftState.ts";
import type { AiDesignSessionInput } from "../../shared/ai/aiTypes.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";

type Controller = ReturnType<typeof createAiDesignDraftController>;
type Scope = { readonly controller: Controller; readonly active: () => boolean; readonly binding: string };

/** A mounted editor owns one account-scoped draft controller. Mounting never sends a write. */
export function useAiDesignDraft(binding: string | null) {
  const [scope, setScope] = useState<Scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ binding: string | null; state: AiDesignDraftState }>({ binding, state: initialAiDesignDraftState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiDesignDraftState });
  useLayoutEffect(() => {
    let active = true;
    setSnapshot({ binding, state: initialAiDesignDraftState });
    if (!binding || binding.length < 16) { setScope(null); return () => { active = false; }; }
    const controller = createAiDesignDraftController({ client: mobileApi, sessionBinding: binding, currentSessionBinding: () => active ? binding : null });
    setScope({ controller, binding, active: () => active });
    const unsubscribe = controller.subscribe(() => { if (active) setSnapshot({ binding, state: controller.getState() }); });
    const activity = AppState.addEventListener("change", next => { if (active && next !== "active") controller.pause(); });
    return () => { active = false; activity.remove(); unsubscribe(); controller.dispose(); };
  }, [binding]);
  const controller = scope?.binding === binding && scope.active() ? scope.controller : null;
  // Closures retain this scope, so callbacks from a previous editor cannot target a new account.
  const current = () => scope?.active() && scope.binding === binding ? controller : null;
  return {
    state: binding && snapshot.binding === binding ? snapshot.state : initialAiDesignDraftState,
    createDraft: (input: AiDesignSessionInput) => current()?.createDraft(input),
    restore: (id: string) => current()?.restore(id),
    saveIntent: (prompt: string) => current()?.saveIntent(prompt),
    refresh: () => current()?.refresh(),
    retryUnconfirmed: () => current()?.retryUnconfirmed(),
    readUnconfirmedCreation: () => current()?.readUnconfirmedCreation(),
    useLatestVersion: () => current()?.useLatestVersion() ?? false,
  };
}
