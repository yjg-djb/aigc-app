import { useCallback, useEffect, useRef, useState } from "react";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { useVoiceInput } from "../../platform/media/useVoiceInput.ts";

/** Finger travel upward (pt) that turns a release into a cancel, as in WeChat's hold to talk. */
export const CANCEL_DISTANCE = 72;
const SHORT_NOTICE_MS = 1400;

export type HoldPhase = "idle" | "holding" | "settling" | "short";

/** Hold to talk on the prompt: hold starts listening, release turns speech into draft text, sliding up cancels.
 * The text is only appended to the draft; this never submits a generation (ADR-0014). */
export function useHoldToTalk(onText: (text: string) => void) {
  const active = useScreenActivity();
  const [phase, setPhase] = useState<HoldPhase>("idle");
  const [cancelling, setCancelling] = useState(false);
  // Screen-reader start: no finger is held, so the overlay offers explicit finish/cancel buttons.
  const [tapMode, setTapMode] = useState(false);
  const accept = useCallback((text: string) => { setPhase("idle"); setTapMode(false); onText(text); }, [onText]);
  const voice = useVoiceInput(true, accept);
  const { cancel } = voice;
  const phaseRef = useRef(phase); phaseRef.current = phase;
  const statusRef = useRef(voice.state.status); statusRef.current = voice.state.status;
  const cancellingRef = useRef(cancelling); cancellingRef.current = cancelling;

  const reset = useCallback(() => { setPhase("idle"); setCancelling(false); setTapMode(false); }, []);
  useEffect(() => { if (!active) { cancel(); reset(); } }, [active, cancel, reset]);
  useEffect(() => {
    if (phase !== "short") return;
    const timer = setTimeout(() => setPhase(current => current === "short" ? "idle" : current), SHORT_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  const begin = useCallback((byTap = false) => {
    if (phaseRef.current === "holding" || phaseRef.current === "settling") return;
    setCancelling(false); setTapMode(byTap); setPhase("holding");
    void voice.start();
  }, [voice]);
  // Top edge (window y) of the overlay's release panel: a finger above it, outside the panel, selects cancel.
  const boundary = useRef<number | null>(null);
  const setCancelBoundary = useCallback((y: number | null) => { boundary.current = y !== null && Number.isFinite(y) ? y : null; }, []);
  const move = useCallback((dy: number, pageY?: number) => {
    if (phaseRef.current !== "holding") return;
    setCancelling(boundary.current !== null && pageY !== undefined ? pageY < boundary.current : dy <= -CANCEL_DISTANCE);
  }, []);
  const release = useCallback((discard = cancellingRef.current) => {
    if (phaseRef.current !== "holding") return;
    setCancelling(false);
    const status = statusRef.current;
    if (status === "failed") { setPhase("settling"); return; }  // Keep the failure visible after the finger lifts.
    if (discard) { voice.cancel(); reset(); return; }
    if (status === "listening") { voice.finish(); setPhase("settling"); return; }
    voice.cancel(); setTapMode(false); setPhase("short");  // Released before the microphone opened.
  }, [voice, reset]);
  const dismiss = useCallback(() => { voice.cancel(); reset(); }, [voice, reset]);

  const failure = phase !== "idle" && phase !== "short" && voice.state.status === "failed" ? voice.state.code : null;
  return { phase, cancelling, tapMode, status: voice.state.status, failure, begin, move, release, dismiss, setCancelBoundary };
}
export type HoldToTalk = ReturnType<typeof useHoldToTalk>;

/** Long press before a hold starts; shorter presses stay taps that focus the field. */
export const HOLD_DELAY_MS = 300;

/** Raw touch handling for the prompt field: a long press on the unfocused field starts hold to talk,
 * vertical travel while held selects cancel, and lifting the finger releases. Returns whether a hold consumed the touch. */
export function useHoldGesture(hold: Pick<HoldToTalk, "begin" | "move" | "release"> | undefined, enabled: boolean, onHoldStart: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const origin = useRef<number | null>(null);
  const clear = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; };
  useEffect(() => clear, []);
  return {
    start(pageY: number) {
      clear();
      if (!hold || !enabled) return;
      timer.current = setTimeout(() => { timer.current = null; origin.current = pageY; onHoldStart(); hold.begin(); }, HOLD_DELAY_MS);
    },
    /** Movement before the hold starts is a scroll or drag, not a long press. */
    move(pageY: number, startedY: number | null) {
      if (origin.current !== null) { hold?.move(pageY - origin.current, pageY); return true; }
      if (startedY === null || Math.abs(pageY - startedY) > 8) clear();
      return false;
    },
    end() {
      clear();
      if (origin.current === null) return false;
      origin.current = null; hold?.release();
      return true;
    },
  };
}
