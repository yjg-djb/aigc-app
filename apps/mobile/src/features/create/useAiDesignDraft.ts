import { useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiDesignDraftController } from "../../shared/ai/aiDesignDraftController.ts";
import { initialAiDesignDraftState, type AiDesignDraftState } from "../../shared/ai/aiDesignDraftState.ts";
import type { AiDesignSessionInput } from "../../shared/ai/aiTypes.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

type Controller = ReturnType<typeof createAiDesignDraftController>;
type Scope = { readonly controller: Controller; readonly active: () => boolean; readonly binding: string;
  readonly pending: () => Promise<unknown> | undefined; readonly track: <T>(operation: Promise<T>) => Promise<T> };

/** A mounted editor owns one account-scoped draft controller. Mounting never sends a write. */
export function useAiDesignDraft(binding: string | null) {
  const activity = useScreenRequestGate();
  const { isActive } = activity;
  const blurred = useRef(false);
  const [scope, setScope] = useState<Scope | null>(null);
  const [snapshot, setSnapshot] = useState<{ binding: string | null; state: AiDesignDraftState }>({ binding, state: initialAiDesignDraftState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiDesignDraftState });
  useLayoutEffect(() => {
    let active = true;
    setSnapshot({ binding, state: initialAiDesignDraftState });
    if (!binding || binding.length < 16) { setScope(null); return () => { active = false; }; }
    const controller = createAiDesignDraftController({ client: activity.client, sessionBinding: binding, currentSessionBinding: () => active ? binding : null });
    let pending: Promise<unknown> | undefined;
    setScope({ controller, binding, active: () => active, pending: () => pending, track: operation => { pending = operation; return operation; } });
    const unsubscribe = controller.subscribe(() => { if (active) setSnapshot({ binding, state: controller.getState() }); });
    const subscription = AppState.addEventListener("change", next => { if (active && next !== "active") controller.pause(); });
    return () => { active = false; subscription.remove(); unsubscribe(); controller.dispose(); };
  }, [binding, activity.client]);
  useLayoutEffect(() => {
    let active = true;
    if (!activity.active) { blurred.current = true; scope?.controller.pause(); }
    else if (blurred.current && scope?.active()) {
      const pending = scope.pending();
      void (async () => {
        await pending;
        if (!active || !scope.active() || !isActive() || scope.pending() !== pending) return;
        blurred.current = false;
        const state = scope.controller.getState();
        if (state.sessionId) scope.track(scope.controller.refresh());
        else if (state.pending?.operation === "create") scope.track(scope.controller.readUnconfirmedCreation());
      })();
    }
    return () => { active = false; };
  }, [activity.active, isActive, scope]);
  const controller = scope?.binding === binding && scope.active() ? scope.controller : null;
  // Closures retain this scope, so callbacks from a previous editor cannot target a new account.
  const current = () => isActive() && scope?.active() && scope.binding === binding ? controller : null;
  const run = <T>(readOrWrite: (controller: Controller) => Promise<T>) => {
    const controller = current();
    if (!controller || !scope) return undefined;
    return scope.track(readOrWrite(controller));
  };
  return {
    state: binding && snapshot.binding === binding ? snapshot.state : initialAiDesignDraftState,
    createDraft: (input: AiDesignSessionInput) => run(controller => controller.createDraft(input)),
    restore: (id: string) => run(controller => controller.restore(id)),
    saveIntent: (prompt: string) => run(controller => controller.saveIntent(prompt)),
    refresh: () => run(controller => controller.refresh()),
    retryUnconfirmed: () => run(controller => controller.retryUnconfirmed()),
    readUnconfirmedCreation: () => run(controller => controller.readUnconfirmedCreation()),
    useLatestVersion: () => current()?.useLatestVersion() ?? false,
  };
}
