import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";
import { mobileApiConfiguration } from "../../../shared/config/mobileRuntime.ts";
import type { VoiceInputAdapter } from "../consumerMediaRuntime.tsx";
import { createVoiceAdapter, type VoiceNativeBridge } from "./createVoiceAdapter.ts";
import { voiceRuntimeAllowed } from "./voiceRuntimePolicy.ts";

/** The owned system speech module (modules/voice). Looking it up never opens the microphone; only start() does. */
function mainVoiceBridge(): VoiceNativeBridge | null {
  if (!voiceRuntimeAllowed(Platform.OS, mobileApiConfiguration.status === "configured" ? mobileApiConfiguration.baseUrl : null)) return null;
  return requireOptionalNativeModule<VoiceNativeBridge>("IdoVoiceInput");
}
const bridge = mainVoiceBridge();
/** Null in any build without the admitted module: voice input then fails explicitly as unavailable. */
export const mainVoiceInput: VoiceInputAdapter | null = bridge ? createVoiceAdapter(bridge) : null;
