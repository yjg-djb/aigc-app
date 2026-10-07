import { createContext, useContext, type ComponentType } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import type { SharingAdapter } from "../sharing/sharingContract.ts";

export type VoiceFailureCode = "unavailable" | "recognizer-unavailable" | "permission-denied" | "busy" | "no-speech" | "network" | "interrupted" | "failed";
export class VoiceInputError extends Error {
  constructor(readonly code: VoiceFailureCode) { super(code); this.name = "VoiceInputError"; }
}
export interface VoiceInputAdapter {
  /** Owned native adapter handles OS permission pauses and cancels on actual background. */
  readonly ownsAppLifecycle?: true;
  recognize(input: { signal: AbortSignal; onListening: () => void; onProcessing?: () => void }): Promise<string>;
  finish(): void;
}
export type FeedVideoProps = {
  readonly uri: string;
  readonly playing: boolean;
  readonly style: StyleProp<ViewStyle>;
  readonly onError: () => void;
  readonly onReady: () => void;
};
export type ConsumerMediaRuntime = {
  readonly Video: ComponentType<FeedVideoProps> | null;
  readonly voice: VoiceInputAdapter | null;
  readonly sharing: SharingAdapter | null;
};
/** Native candidates are injected only by the isolated spike entry. Main remains closed
 * until registry admission; no dynamic import, mock result, or native dependency here. */
const unavailable: ConsumerMediaRuntime = Object.freeze({ Video: null, voice: null, sharing: null });
export const ConsumerMediaContext = createContext<ConsumerMediaRuntime>(unavailable);
export function useConsumerMedia(): ConsumerMediaRuntime { return useContext(ConsumerMediaContext); }
