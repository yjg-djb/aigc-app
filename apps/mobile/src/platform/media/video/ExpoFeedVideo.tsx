import { useEffect, useLayoutEffect, useRef } from "react";
import { useVideoPlayer, VideoView } from "expo-video";
import type { FeedVideoProps } from "../consumerMediaRuntime.tsx";
import { createFeedPlayback } from "./createFeedPlayback.ts";
/** useVideoPlayer releases the native player on unmount; main owns the three-row window. */
export function ExpoFeedVideo({ uri, playing, style, onReady, onError }: FeedVideoProps) {
  const callbacks = useRef({ onReady, onError });
  const desired = useRef(playing);
  const control = useRef<ReturnType<typeof createFeedPlayback> | null>(null);
  useLayoutEffect(() => { callbacks.current = { onReady, onError }; desired.current = playing; }, [onReady, onError, playing]);
  const player = useVideoPlayer(null, value => {
    value.loop = true;
    value.keepScreenOnWhilePlaying = true;
    value.staysActiveInBackground = false;
    value.showNowPlayingNotification = false;
    value.audioMixingMode = "doNotMix";
    value.bufferOptions = { preferredForwardBufferDuration: 5 };
  });
  useEffect(() => {
    const instance = createFeedPlayback(player, uri, desired.current, () => callbacks.current.onError());
    control.current = instance;
    return () => {
      control.current = null;
      if (!instance.dispose()) callbacks.current.onError();
    };
  }, [player, uri]);
  useEffect(() => { control.current?.setPlaying(playing); }, [playing]);
  return <VideoView player={player} style={style} nativeControls={false} contentFit="cover" surfaceType="textureView" allowsPictureInPicture={false} fullscreenOptions={{ enable: false }}
    onFirstFrameRender={() => callbacks.current.onReady()} />;
}
