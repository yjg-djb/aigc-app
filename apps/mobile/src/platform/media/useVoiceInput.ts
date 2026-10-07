import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { ScreenFocusContext } from "../navigation/ScreenFocus.tsx";
import { useConsumerMedia, VoiceInputError, type VoiceFailureCode } from "./consumerMediaRuntime.tsx";

const applicationIsBackground = () => AppState.currentState === "background";

export type VoiceInputState = { status: "idle" | "starting" | "listening" | "processing" }
  | { status: "failed"; code: VoiceFailureCode };

export function useVoiceInput(open: boolean, onText: (text: string) => void) {
  const { voice } = useConsumerMedia();
  const active = useContext(ScreenFocusContext);
  const [state, setState] = useState<VoiceInputState>({ status: "idle" });
  const [scope, setScope] = useState({ open, active, voice });
  if (scope.open !== open || scope.active !== active || scope.voice !== voice) {
    setScope({ open, active, voice }); setState({ status: "idle" });
  }
  const owner = useRef<AbortController | null>(null);
  const accept = useRef(onText);
  const permitted = useRef(false);
  const cancel = useCallback(() => { const prior = owner.current; owner.current = null; prior?.abort(); }, []);
  useLayoutEffect(() => { accept.current = onText; }, [onText]);
  useLayoutEffect(() => {
    permitted.current = open && active;
    return () => { permitted.current = false; cancel(); };
  }, [open, active, voice, cancel]);
  useEffect(() => {
    // Android permission activities can report background before a microphone is opened.
    // Owned native modules distinguish this from ON_STOP and cancel recording themselves.
    if (voice?.ownsAppLifecycle) return;
    const subscription = AppState.addEventListener("change", value => { if (value === "background") { cancel(); setState({ status: "idle" }); } });
    return () => subscription.remove();
  }, [cancel, voice]);
  const start = async () => {
    if (!permitted.current || owner.current || applicationIsBackground()) return;
    if (!voice) { setState({ status: "failed", code: "unavailable" }); return; }
    const attempt = new AbortController(); owner.current = attempt;
    setState({ status: "starting" });
    try {
      const text = await voice.recognize({ signal: attempt.signal, onListening: () => {
        if (owner.current === attempt && permitted.current) setState({ status: "listening" });
      }, onProcessing: () => {
        if (owner.current === attempt && permitted.current) setState({ status: "processing" });
      } });
      if (owner.current !== attempt || !permitted.current || attempt.signal.aborted) return;
      if (applicationIsBackground()) { setState({ status: "idle" }); return; }
      const trimmed = text.trim();
      if (!trimmed) throw new VoiceInputError("no-speech");
      owner.current = null;
      setState({ status: "idle" });
      accept.current(trimmed); // Draft update only: never submits or calls an AI/search API.
    } catch (error) {
      if (owner.current === attempt && permitted.current && !attempt.signal.aborted) {
        setState({ status: "failed", code: error instanceof VoiceInputError ? error.code : "failed" });
      }
    } finally { if (owner.current === attempt) owner.current = null; }
  };
  const finish = () => {
    if (!owner.current || !voice || state.status !== "listening") return;
    setState({ status: "processing" });
    try { voice.finish(); } catch { cancel(); setState({ status: "failed", code: "failed" }); }
  };
  return { state, start, finish, cancel };
}
