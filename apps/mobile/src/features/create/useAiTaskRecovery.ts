import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiTaskController } from "../../shared/ai/aiTaskController.ts";
import { initialAiTaskState, type AiTaskState } from "../../shared/ai/aiTaskState.ts";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";

type Controller = ReturnType<typeof createAiTaskController>;
type Handle = { readonly controller: Controller; readonly binding: string; readonly unsubscribe: () => void };
type Snapshot = { readonly binding: string | null; readonly state: AiTaskState };

/** Read-only UI facade. Create/cancel/retry writes remain behind the unfinished Agent integration gate. */
export function useAiTaskRecovery(binding: string | null, visible = true) {
  const activity = useScreenRequestGate(visible);
  const { isActive } = activity;
  const currentBinding = useRef(binding);
  const handle = useRef<Handle | null>(null);
  const operation = useRef<Promise<unknown> | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ binding: null, state: initialAiTaskState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiTaskState });

  const replaceController = useCallback((expectedBinding: string): Controller | null => {
    if (currentBinding.current !== expectedBinding) return null;
    handle.current?.unsubscribe(); handle.current?.controller.dispose();
    const controller = createAiTaskController({ client: activity.client, sessionBinding: expectedBinding, currentSessionBinding: () => currentBinding.current, maximumPolls: 6 });
    const unsubscribe = controller.subscribe(() => setSnapshot({ binding: expectedBinding, state: controller.getState() }));
    handle.current = { controller, binding: expectedBinding, unsubscribe };
    operation.current = null;
    setSnapshot({ binding: expectedBinding, state: controller.getState() });
    return controller;
  }, [activity.client]);

  useLayoutEffect(() => {
    currentBinding.current = binding;
    if (!binding) return undefined;
    replaceController(binding);
    const activity = AppState.addEventListener("change", next => {
      if (next !== "active" && handle.current?.binding === binding) handle.current.controller.pause();
    });
    return () => {
      if (currentBinding.current === binding) currentBinding.current = null;
      activity.remove();
      if (handle.current?.binding === binding) {
        handle.current.unsubscribe(); handle.current.controller.dispose(); handle.current = null;
      }
    };
  }, [binding, replaceController]);

  useLayoutEffect(() => {
    const controller = handle.current?.controller;
    const pending = operation.current;
    let active = true;
    if (!activity.active) controller?.pause();
    else if (controller?.getState().generationId) void (async () => {
      // Let the aborted controller operation release its busy state before authoritative recovery.
      await pending;
      if (active && isActive() && handle.current?.controller === controller && operation.current === pending) operation.current = controller.resume();
    })();
    return () => { active = false; };
  }, [activity.active, binding, isActive]);

  const openTask = useCallback((generationId: string) => {
    const expectedBinding = currentBinding.current;
    if (!expectedBinding || !isActive()) return;
    const controller = replaceController(expectedBinding);
    if (controller) operation.current = controller.restore(generationId);
  }, [isActive, replaceController]);
  const resume = useCallback(() => {
    if (isActive() && currentBinding.current && handle.current?.binding === currentBinding.current) operation.current = handle.current.controller.resume();
  }, [isActive]);
  const pause = useCallback(() => { handle.current?.controller.pause(); }, []);
  const clear = useCallback(() => { if (currentBinding.current) replaceController(currentBinding.current); }, [replaceController]);
  const state = binding && snapshot.binding === binding ? snapshot.state : initialAiTaskState;
  return { state, openTask, resume, pause, clear };
}
