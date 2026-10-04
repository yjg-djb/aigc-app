import { useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiDesignDraftController, type AiDesignDraftOutcome } from "../../shared/ai/aiDesignDraftController.ts";
import { initialAiDesignDraftState, type AiDesignDraftState } from "../../shared/ai/aiDesignDraftState.ts";
import type { AiDesignSessionInput } from "../../shared/ai/aiTypes.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

type Controller = ReturnType<typeof createAiDesignDraftController>;
type Scope = { readonly controller: Controller; readonly active: () => boolean; readonly binding: string;
  readonly pending: () => Promise<AiDesignDraftOutcome> | undefined;
  readonly track: (operation: () => Promise<AiDesignDraftOutcome>) => Promise<AiDesignDraftOutcome> };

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
    let pending: Promise<AiDesignDraftOutcome> | undefined, busy = false;
    setScope({ controller, binding, active: () => active, pending: () => pending, track: operation => {
      // A blocked click must not replace the operation whose completion releases
      // the controller's busy state, including after pause changes its UI phase.
      if (busy) return Promise.resolve("blocked");
      busy = true;
      try {
        const result = operation(); pending = result;
        const settled = () => { if (pending === result) busy = false; };
        void result.then(settled, settled);
        return result;
      } catch (error) { busy = false; throw error; }
    } });
    const unsubscribe = controller.subscribe(() => { if (active) setSnapshot({ binding, state: controller.getState() }); });
    const subscription = AppState.addEventListener("change", next => { if (active && next !== "active") controller.pause(); });
    return () => { active = false; subscription.remove(); unsubscribe(); controller.dispose(); };
  }, [binding, activity.client]);
  useLayoutEffect(() => {
    let active = true;
    if (!activity.active) { blurred.current = true; scope?.controller.pause(); }
    else if (blurred.current && scope?.active()) {
      void (async () => {
        while (active && scope.active() && isActive()) {
          const pending = scope.pending();
          // Wait for completion, not a successful outcome. Only the authority
          // read below can resolve an interrupted command; its key stays intact.
          await Promise.allSettled(pending ? [pending] : []);
          if (!active || !scope.active() || !isActive()) return;
          if (scope.pending() !== pending) continue;
          const state = scope.controller.getState();
          const recovery = state.sessionId ? scope.track(() => scope.controller.refresh())
            : state.pending?.operation === "create" ? scope.track(() => scope.controller.readUnconfirmedCreation()) : undefined;
          if (recovery && scope.pending() !== recovery) continue;
          blurred.current = false;
          return;
        }
      })();
    }
    return () => { active = false; };
  }, [activity.active, isActive, scope]);
  const controller = scope?.binding === binding && scope.active() ? scope.controller : null;
  // Closures retain this scope, so callbacks from a previous editor cannot target a new account.
  const current = () => isActive() && scope?.active() && scope.binding === binding ? controller : null;
  const run = (readOrWrite: (controller: Controller) => Promise<AiDesignDraftOutcome>) => {
    const controller = current();
    if (!controller || !scope) return undefined;
    return scope.track(() => readOrWrite(controller));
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
