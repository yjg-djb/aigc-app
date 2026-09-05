import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiTaskController } from "../../shared/ai/aiTaskController.ts";
import { initialAiTaskState, type AiTaskState } from "../../shared/ai/aiTaskState.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";

type Controller = ReturnType<typeof createAiTaskController>;
type Handle = { readonly controller: Controller; readonly binding: string; readonly unsubscribe: () => void };
type Snapshot = { readonly binding: string | null; readonly state: AiTaskState };

/** Read-only UI facade. Create/cancel/retry writes remain behind the unfinished Agent integration gate. */
export function useAiTaskRecovery(binding: string | null) {
  const currentBinding = useRef(binding);
  const handle = useRef<Handle | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot>({ binding: null, state: initialAiTaskState });
  if (snapshot.binding !== binding) setSnapshot({ binding, state: initialAiTaskState });

  const replaceController = useCallback((expectedBinding: string): Controller | null => {
    if (currentBinding.current !== expectedBinding) return null;
    handle.current?.unsubscribe(); handle.current?.controller.dispose();
    const controller = createAiTaskController({ client: mobileApi, sessionBinding: expectedBinding, currentSessionBinding: () => currentBinding.current, maximumPolls: 6 });
    const unsubscribe = controller.subscribe(() => setSnapshot({ binding: expectedBinding, state: controller.getState() }));
    handle.current = { controller, binding: expectedBinding, unsubscribe };
    setSnapshot({ binding: expectedBinding, state: controller.getState() });
    return controller;
  }, []);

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

  const openTask = useCallback((generationId: string) => {
    const expectedBinding = currentBinding.current;
    if (!expectedBinding) return;
    const controller = replaceController(expectedBinding);
    if (controller) void controller.restore(generationId);
  }, [replaceController]);
  const resume = useCallback(() => {
    if (currentBinding.current && handle.current?.binding === currentBinding.current) void handle.current.controller.resume();
  }, []);
  const pause = useCallback(() => { handle.current?.controller.pause(); }, []);
  const clear = useCallback(() => { if (currentBinding.current) replaceController(currentBinding.current); }, [replaceController]);
  const state = binding && snapshot.binding === binding ? snapshot.state : initialAiTaskState;
  return { state, openTask, resume, pause, clear };
}
