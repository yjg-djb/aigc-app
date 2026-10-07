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
      let listening: { remove(): void } | undefined;
      let processing: { remove(): void } | undefined;
      let rejectCancellation!: (reason: VoiceInputError) => void;
      const cancelled = new Promise<never>((_, reject) => { rejectCancellation = reject; });
      const abort = () => {
        try { bridge.cancel(id); rejectCancellation(new VoiceInputError("interrupted")); }
        catch { rejectCancellation(new VoiceInputError("failed")); }
      };
      try {
        listening = bridge.addListener("listening", event => { if (pending === id && event.id === id && !signal.aborted) onListening(); });
        processing = bridge.addListener("processing", event => { if (pending === id && event.id === id && !signal.aborted) onProcessing?.(); });
        if (signal.aborted) throw new VoiceInputError("interrupted");
        signal.addEventListener("abort", abort, { once: true });
        const recognition = Promise.resolve().then(() => {
          if (signal.aborted) throw new VoiceInputError("interrupted");
          return bridge.start(id);
        });
        const result = await Promise.race([recognition, cancelled]);
        if (signal.aborted) throw new VoiceInputError("interrupted");
        if (result.status === "failed") throw new VoiceInputError(result.code);
        if (!result.text.trim()) throw new VoiceInputError("no-speech");
        return result.text.trim();
      } finally {
        signal.removeEventListener("abort", abort);
        // A native listener failure must not strand the other listener or the JS session lock.
        try { listening?.remove(); }
        finally { try { processing?.remove(); } finally { if (pending === id) pending = null; } }
      }
    },
    finish() { if (pending) bridge.finish(pending); },
  };
}
