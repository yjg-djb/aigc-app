import { createContext, useContext, useLayoutEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { mobileApi } from "../../shared/api/mobileApi.ts";
import { createScreenRequestGate } from "./screenRequestGate.ts";

export const ScreenFocusContext = createContext(true);

/** Navigation focus and process foreground are independent requirements for observation. */
export function useScreenActivity() {
  const focused = useContext(ScreenFocusContext);
  const [foreground, setForeground] = useState(AppState.currentState === "active");
  useLayoutEffect(() => {
    setForeground(AppState.currentState === "active");
    const subscription = AppState.addEventListener("change", state => setForeground(state === "active"));
    return () => subscription.remove();
  }, []);
  return focused && foreground;
}

export function useScreenRequestGate(visible = true) {
  const screenActive = useScreenActivity();
  const active = screenActive && visible;
  const [gate] = useState(() => createScreenRequestGate(mobileApi));
  const [focus, setFocus] = useState({ active, revision: 0 });
  if (focus.active !== active) setFocus({ active, revision: focus.revision + 1 });
  useLayoutEffect(() => {
    if (active) gate.open(); else gate.close();
    return () => gate.close();
  }, [active, gate]);
  return useMemo(() => ({ ...gate, active, revision: focus.revision }), [gate, active, focus.revision]);
}
