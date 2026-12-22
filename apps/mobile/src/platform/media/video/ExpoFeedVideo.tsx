import { useEffect, useLayoutEffect, useRef } from "react";
import { useVideoPlayer, VideoView } from "expo-video";
import type { FeedVideoProps } from "../consumerMediaRuntime.tsx";
import { createFeedPlayback } from "./createFeedPlayback.ts";
/** useVideoPlayer releases the native player on unmount; main owns the three-row window. */
export function ExpoFeedVideo({ uri, playing, style, onReady, onError, onProgress, initialPositionSeconds = 0 }: FeedVideoProps) {
  const callbacks = useRef({ onReady, onError, onProgress });
  const desired = useRef(playing);
  const control = useRef<ReturnType<typeof createFeedPlayback> | null>(null);
  useLayoutEffect(() => { callbacks.current = { onReady, onError, onProgress }; desired.current = playing; }, [onReady, onError, onProgress, playing]);
  const player = useVideoPlayer(null, value => {
    value.loop = true;
    value.timeUpdateEventInterval = 0.25;
    value.keepScreenOnWhilePlaying = true;
    value.staysActiveInBackground = false;
    value.showNowPlayingNotification = false;
    value.audioMixingMode = "doNotMix";
    value.bufferOptions = { preferredForwardBufferDuration: 1.5, minBufferForPlayback: 1 };
  });
  useEffect(() => {
    let restored=false;
    const status=player.addListener("statusChange",event=>{
      if(event.status!=="readyToPlay")callbacks.current.onProgress?.(player.currentTime,false);
      if(event.status==="readyToPlay"&&!restored){
        restored=true;
        if(initialPositionSeconds>0&&Number.isFinite(initialPositionSeconds)){
          try{
            const target = Number.isFinite(player.duration) && player.duration > 0.2
              ? Math.min(initialPositionSeconds, Math.max(0, player.duration - 0.1))
              : initialPositionSeconds;
            player.currentTime = target;
          }
          catch{callbacks.current.onError("seek");}
        }
      }
    });
    const progress=player.addListener("timeUpdate",event=>callbacks.current.onProgress?.(event.currentTime,desired.current&&player.playing&&player.status==="readyToPlay"));
    const playback=player.addListener("playingChange",event=>{if(!event.isPlaying)callbacks.current.onProgress?.(player.currentTime,false);});
    const instance = createFeedPlayback(player, uri, desired.current, reason => callbacks.current.onError(reason));
    control.current = instance;
    return () => {
      control.current = null;
      status.remove();progress.remove();playback.remove();
      instance.dispose();
    };
  }, [player, uri, initialPositionSeconds]);
  useEffect(() => { control.current?.setPlaying(playing); }, [playing]);
  return <VideoView player={player} style={style} nativeControls={false} contentFit="cover" surfaceType="textureView" allowsPictureInPicture={false} fullscreenOptions={{ enable: false }}
    onFirstFrameRender={() => callbacks.current.onReady()} />;
}
