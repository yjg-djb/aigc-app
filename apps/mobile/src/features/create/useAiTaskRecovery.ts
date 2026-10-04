import { useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiTaskController, type AiTaskOutcome } from "../../shared/ai/aiTaskController.ts";
import { initialAiTaskState, type AiTaskState } from "../../shared/ai/aiTaskState.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

type Controller = ReturnType<typeof createAiTaskController>;
type RecoveryWait = { active: boolean };
type Handle = {
  readonly controller: Controller; readonly binding: string; readonly active: () => boolean;
  readonly pending: Set<Promise<AiTaskOutcome>>; readonly track: (operation: Promise<AiTaskOutcome>) => void;
  readonly replace: () => Handle | null; readonly dispose: () => void;
  recovery: RecoveryWait | null;
};
type Snapshot = { readonly handle: Handle | null; readonly state: AiTaskState };

/** Read-only UI facade. Create/cancel/retry writes remain behind the unfinished Agent integration gate. */
export function useAiTaskRecovery(binding: string | null, visible = true) {
  const activity = useScreenRequestGate(visible);
  const { isActive } = activity;
  const handle = useRef<Handle | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ handle: null, state: initialAiTaskState });

  useLayoutEffect(() => {
    if (!binding) return;
    let mounted = true;
    const replace = (previous: Handle | null): Handle | null => {
      if (!mounted || handle.current !== previous) return null;
      previous?.dispose();
      let active = true;
      const controller = createAiTaskController({ client: activity.client, sessionBinding: binding,
        currentSessionBinding: () => mounted && active ? binding : null, maximumPolls: 6 });
      const pending = new Set<Promise<AiTaskOutcome>>();
      const owner: Handle = {
        controller, binding, active: () => mounted && active, pending, recovery: null,
        track: operation => {
          // A blocked resume must not hide a real initial read. Observation can
          // still be interrupted explicitly: the controller owns its busy gate.
          pending.add(operation);
          const settled = () => { pending.delete(operation); };
          void operation.then(settled, settled);
        },
        replace: () => replace(owner),
        dispose: () => { active = false; unsubscribe(); controller.dispose(); },
      };
      handle.current = owner;
      const unsubscribe = controller.subscribe(() => {
        if (owner.active() && handle.current === owner) setSnapshot({ handle: owner, state: controller.getState() });
      });
      setSnapshot({ handle: owner, state: controller.getState() });
      return owner;
    };
    replace(null);
    const subscription = AppState.addEventListener("change", next => {
      if (mounted && next !== "active") handle.current?.controller.pause();
    });
    return () => {
      mounted = false; subscription.remove();
      handle.current?.dispose(); handle.current = null;
    };
  }, [binding, activity.client]);

  useLayoutEffect(() => {
    const owner = handle.current;
    const recovery: RecoveryWait = { active: true };
    if (!activity.active) owner?.controller.pause();
    else if (owner?.controller.getState().generationId) {
      owner.recovery = recovery;
      const current = () => recovery.active && isActive() && owner.active() && handle.current === owner;
      void (async () => {
        while (current()) {
          // Closing the screen gate settles the interrupted reads. A new valid
          // operation may start while waiting; drain that operation too.
          await Promise.allSettled([...owner.pending]);
          if (!current()) return;
          if (owner.pending.size) continue;
          owner.track(owner.controller.resume());
          return;
        }
      })();
    }
    return () => {
      recovery.active = false;
      if (owner?.recovery === recovery) owner.recovery = null;
    };
  }, [activity.active, binding, isActive]);

  // A rendered callback retains its exact committed task, even across account
  // A-B-A changes or replacing a task with another task for the same account.
  const owner = snapshot.handle;
  const current = () => owner && owner.binding === binding && owner.active() && handle.current === owner && activity.active && isActive() ? owner : null;
  const openTask = (generationId: string) => {
    const next = current()?.replace();
    if (next) next.track(next.controller.restore(generationId));
  };
  const resume = () => {
    const owner = current();
    if (!owner) return;
    const recovery = owner.recovery, operation = owner.controller.resume();
    owner.track(operation);
    // An accepted explicit observation satisfies only the return waiter that
    // existed when it started. A blocked click must leave that waiter intact.
    if (recovery) void operation.then(outcome => {
      if (outcome === "settled" || outcome === "paused") recovery.active = false;
    }, () => { recovery.active = false; });
  };
  const pause = () => {
    const owner = current();
    if (owner) { if (owner.recovery) owner.recovery.active = false; owner.controller.pause(); }
  };
  const clear = () => { current()?.replace(); };
  const state = owner?.binding === binding && owner.active() ? snapshot.state : initialAiTaskState;
  return { state, openTask, resume, pause, clear };
}
