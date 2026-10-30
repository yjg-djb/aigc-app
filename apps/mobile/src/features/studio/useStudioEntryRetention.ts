import { useLayoutEffect, useRef, useState } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";

export const STUDIO_RETURN_WINDOW_MS = 30 * 60 * 1000;

/** Only the current canvas expires. Saved works and server tasks are untouched. */
export function useStudioEntryRetention(scope: string) {
  const active = useScreenActivity();
  const [view, setView] = useState({ scope, epoch: 0, clearSource: false });
  const timeline = useRef({ scope, active, leftAt: active ? null : Date.now() as number | null });
  useLayoutEffect(() => {
    const now = Date.now(), previous = timeline.current;
    if (previous.scope !== scope) {
      timeline.current = { scope, active, leftAt: active ? null : now };
      setView({ scope, epoch: 0, clearSource: false });
      return;
    }
    if (previous.active && !active) previous.leftAt = now;
    if (!previous.active && active && previous.leftAt !== null) {
      const elapsed = now - previous.leftAt;
      if (!Number.isFinite(elapsed) || elapsed < 0 || elapsed >= STUDIO_RETURN_WINDOW_MS) {
        setView(current => ({ scope, epoch: current.scope === scope ? current.epoch + 1 : 1, clearSource: true }));
      }
      previous.leftAt = null;
    }
    previous.active = active;
  }, [scope, active]);
  return view.scope === scope ? view : { scope, epoch: 0, clearSource: false };
}
