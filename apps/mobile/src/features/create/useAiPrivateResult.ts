import { useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { createAiPrivateResultController, initialPrivateResultState, type AiPrivateResultState } from "../../shared/ai/aiPrivateResultController.ts";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";

export function useAiPrivateResult(binding: string, id: string) {
  const focused = useScreenActivity();
  const visible = useRef(focused);
  const current = useRef<string | null>(binding), handle = useRef<ReturnType<typeof createAiPrivateResultController> | null>(null);
  const [snapshot, setSnapshot] = useState<{ binding: string; id: string; state: AiPrivateResultState }>({ binding, id, state: initialPrivateResultState });
  useLayoutEffect(() => {
    current.current = binding;
    const controller = createAiPrivateResultController({ client: mobileApi, generationId: id, sessionBinding: binding, currentSessionBinding: () => current.current });
    handle.current = controller;
    const unsubscribe = controller.subscribe(() => setSnapshot({ binding, id, state: controller.getState() }));
    setSnapshot({ binding, id, state: controller.getState() });
    const activity = AppState.addEventListener("change", next => { if (next !== "active") controller.pause(); });
    return () => { current.current = null; activity.remove(); unsubscribe(); controller.dispose(); handle.current = null; };
  }, [binding, id]);
  useLayoutEffect(() => {
    visible.current = focused;
    if (!focused) handle.current?.pause();
    // Private previews require another explicit load after returning.
    return () => { visible.current = false; };
  }, [focused]);
  return {
    state: focused && snapshot.binding === binding && snapshot.id === id ? snapshot.state : initialPrivateResultState,
    load: () => { if (visible.current && AppState.currentState === "active") void handle.current?.load(); },
    remove: () => { if (visible.current && AppState.currentState === "active") void handle.current?.remove(); },
    askRemoval: () => handle.current?.askRemoval(), cancelRemoval: () => handle.current?.cancelRemoval(), imageFailed: () => handle.current?.imageFailed(),
  };
}
