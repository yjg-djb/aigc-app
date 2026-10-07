import { VoiceInputError, type VoiceInputAdapter, type VoiceFailureCode } from "../../../src/platform/media/consumerMediaRuntime.tsx";
export type VoiceNativeResult = { status: "recognized"; text: string } | { status: "failed"; code: VoiceFailureCode };
export interface VoiceNativeBridge {
  start(id: string): Promise<VoiceNativeResult>;
  finish(id: string): void;
  cancel(id: string): void;
  addListener(event: "listening" | "processing", listener: (event: { id: string }) => void): { remove(): void };
}
export function createVoiceAdapter(bridge: VoiceNativeBridge): VoiceInputAdapter {
  let sequence = 0;
  let pending: string | null = null;
  return {
    ownsAppLifecycle: true,
    async recognize({ signal, onListening, onProcessing }) {
      if (signal.aborted) throw new VoiceInputError("interrupted");
      if (pending) throw new VoiceInputError("busy");
      const id = String(++sequence); pending = id;
      const listener = bridge.addListener("listening", event => { if (pending === id && event.id === id && !signal.aborted) onListening(); });
      const processing = bridge.addListener("processing", event => { if (pending === id && event.id === id && !signal.aborted) onProcessing?.(); });
      const abort = () => bridge.cancel(id);
      signal.addEventListener("abort", abort, { once: true });
      try {
        const result = await bridge.start(id);
        if (signal.aborted) throw new VoiceInputError("interrupted");
        if (result.status === "failed") throw new VoiceInputError(result.code);
        if (!result.text.trim()) throw new VoiceInputError("no-speech");
        return result.text.trim();
      } finally {
        signal.removeEventListener("abort", abort); listener.remove(); processing.remove();
        if (pending === id) pending = null;
      }
    },
    finish() { if (pending) bridge.finish(pending); },
  };
}
