import type { ReactNode } from "react";
import { Platform } from "react-native";
import { ConsumerMediaProvider } from "../ConsumerMediaProvider.tsx";
import type { ConsumerMediaRuntime } from "../consumerMediaRuntime.tsx";
import { mobileApiConfiguration } from "../../../shared/config/mobileRuntime.ts";
import { mainVoiceInput } from "../voice/mainVoiceInput.ts";
import { ExpoFeedVideo } from "./ExpoFeedVideo.tsx";
import { videoRuntimeAllowed } from "./videoRuntimePolicy.ts";

const runtime: ConsumerMediaRuntime = Object.freeze({
  Video: videoRuntimeAllowed(Platform.OS, mobileApiConfiguration.status === "configured" ? mobileApiConfiguration.baseUrl : null)
    ? ExpoFeedVideo : null,
  voice: mainVoiceInput,  // ADR-0014 internal candidate; null when the owned module is absent.
  sharing: null,
});
/** Native dependency/config admission is checked before bundling; this is the actual main-app assembly. */
export function MainVideoProvider({ children }: { readonly children: ReactNode }) {
  return <ConsumerMediaProvider runtime={runtime}>{children}</ConsumerMediaProvider>;
}
