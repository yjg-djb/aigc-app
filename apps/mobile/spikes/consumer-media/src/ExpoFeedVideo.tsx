import { useEffect, useLayoutEffect, useRef } from "react";
import { useVideoPlayer, VideoView } from "expo-video";
import type { FeedVideoProps } from "../../../src/platform/media/consumerMediaRuntime.tsx";
/** useVideoPlayer releases the native player on unmount; main owns the three-row window. */
export function ExpoFeedVideo({ uri, playing, style, onReady, onError }: FeedVideoProps) {
  const callbacks = useRef({ onReady, onError });
  const desired = useRef(playing);
  useLayoutEffect(() => { callbacks.current = { onReady, onError }; desired.current = playing; }, [onReady, onError, playing]);
  const player = useVideoPlayer(null, value => {
    value.loop = true;
    value.staysActiveInBackground = false;
    value.showNowPlayingNotification = false;
    value.audioMixingMode = "doNotMix";
    value.bufferOptions = { preferredForwardBufferDuration: 5 };
  });
  useEffect(() => {
    let live = true;
    const status = player.addListener("statusChange", event => {
      if (live && event.status === "error") { player.pause(); callbacks.current.onError(); }
    });
    void player.replaceAsync({ uri, useCaching: false }).then(() => {
      if (live) { if (desired.current) player.play(); else player.pause(); }
    }, () => { if (live) callbacks.current.onError(); });
    return () => { live = false; status.remove(); player.pause(); };
  }, [player, uri]);
  useEffect(() => { if (playing) player.play(); else player.pause(); }, [player, playing]);
  return <VideoView player={player} style={style} nativeControls={false} contentFit="cover" surfaceType="textureView" allowsPictureInPicture={false}
    onFirstFrameRender={() => callbacks.current.onReady()} />;
}
