import { useMemo, type ReactNode } from "react";
import { requireNativeModule } from "expo";
import { ConsumerMediaProvider } from "../../../src/platform/media/ConsumerMediaProvider.tsx";
import { ExpoFeedVideo } from "./ExpoFeedVideo.tsx";
import { createVoiceAdapter, type VoiceNativeBridge } from "./createVoiceAdapter.ts";
import { createSharingAdapter, type ShareAssetsBridge } from "./createSharingAdapter.ts";
const voice = createVoiceAdapter(requireNativeModule<VoiceNativeBridge>("IdoVoiceInput"));
const assets = requireNativeModule<ShareAssetsBridge>("IdoShareAssets");
/** Only an isolated entry may import this file. No main-app or EAS config is changed.
 * webBase must be the independently verified PUBLIC consumer-web landing origin/path.
 * It is deliberately not inferred from the authenticated API or login URL. */
export function ConsumerMediaCandidate({ children, verifiedWebBase }: { children: ReactNode; verifiedWebBase: string | null }) {
  const runtime = useMemo(() => ({ Video: ExpoFeedVideo, voice,
    sharing: createSharingAdapter({ webBase: verifiedWebBase, assets, wechat: null, wechatConfiguration: null }),
  }), [verifiedWebBase]);
  return <ConsumerMediaProvider runtime={runtime}>{children}</ConsumerMediaProvider>;
}
