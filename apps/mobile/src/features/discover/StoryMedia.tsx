import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useConsumerMedia, type FeedVideoErrorReason, type FeedVideoProps } from "../../platform/media/consumerMediaRuntime.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { useReducedMotion } from "../../shared/accessibility/useReducedMotion.ts";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";
import { colors, motion, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import type { FeedPlaybackMemory } from "../../shared/content/recommendationFeedback.ts";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { discoverMessages } from "./discoverMessages.ts";

export function StoryMedia({ content, inWindow, active, current, obscured, memory, bufferBottomOffset = 0, onProgress, onFeedback }: {
 content:PublicContent;inWindow:boolean;active:boolean;obscured:boolean;memory?:FeedPlaybackMemory;
 bufferBottomOffset?:number;
 /** The feed's current page. A tap pause belongs to this visit only: once another page is current it ends, so a video
  * swiped back to plays again from where it was (user, 2026-11-09). Undefined (outside the feed) keeps the pause. */
 current?:boolean;
 onProgress?:(position:number,playing:boolean)=>void;onFeedback?:()=>void;
}) {
 const { Video }=useConsumerMedia(), foreground=useScreenActivity(),reducedMotion=useReducedMotion();
 const [localMemory]=useState<FeedPlaybackMemory>(()=>new Map());
 const playbackMemory=memory??localMemory;
 const identity=`${content.id}:${content.publicationVersion}:${content.videoUrl}`;
 const [paused,setPaused]=useState(()=>playbackMemory.get(identity)?.paused??false);
 const [failed,setFailed]=useState(false),[attempt,setAttempt]=useState(0);
 const [visibleMountToken,setVisibleMountToken]=useState<string|null>(null);
 const [bufferingVisible,setBufferingVisible]=useState(false);
 const [lastForeground,setLastForeground]=useState(foreground);
 const [lastInWindow,setLastInWindow]=useState(inWindow);
 const [lastActive,setLastActive]=useState(active);
 const previousForeground=useRef(foreground);
 const previousInWindow=useRef(inWindow);
 const transientRetryBudget=useRef<number>(VIDEO_TRANSIENT_RETRY_DELAYS_MS.length);
 const retryTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 if(lastForeground!==foreground){
  setLastForeground(foreground);
  if(foreground&&failed){setFailed(false);setAttempt(v=>v+1);}
 }
 if(lastInWindow!==inWindow){
  setLastInWindow(inWindow);
  if(inWindow&&failed){setFailed(false);setAttempt(v=>v+1);}
 }
 if(lastActive!==active){
  setLastActive(active);
  if(active&&failed){setFailed(false);setAttempt(v=>v+1);}
 }
 const [opacity]=useState(()=>new Animated.Value(paused?0.65:0));
 const position=useRef(playbackMemory.get(identity)?.position??0);
 const isVideo=content.kind==="video";
 const mountPlayer=isVideo&&Video!==null&&!!content.videoUrl&&inWindow&&foreground&&!failed;
 const playing=active&&!obscured&&!paused&&foreground;
 const mountToken=`${identity}:${attempt}`;
 const videoVisible=mountPlayer&&visibleMountToken===mountToken;
 const waitingForVideo=mountPlayer&&playing&&!videoVisible;
 // Re-entering the player window mounts a fresh native player, even for the same URL.
 if(!mountPlayer && visibleMountToken!==null)setVisibleMountToken(null);
 if(!waitingForVideo && bufferingVisible)setBufferingVisible(false);
 useEffect(()=>{
  if(!waitingForVideo)return;
  const timer=setTimeout(()=>setBufferingVisible(true),BUFFERING_BAR_DELAY_MS);
  return()=>clearTimeout(timer);
 },[waitingForVideo]);
 const showBufferingBar=waitingForVideo&&bufferingVisible;
 const callbacks=useRef({onProgress,paused,playing,foreground,inWindow});
 useLayoutEffect(()=>{
  callbacks.current={onProgress,paused,playing,foreground,inWindow};
  if((!previousForeground.current&&foreground)||(!previousInWindow.current&&inWindow)){
   transientRetryBudget.current=VIDEO_TRANSIENT_RETRY_DELAYS_MS.length;
  }
  if((!foreground||!inWindow)&&retryTimer.current){
   clearTimeout(retryTimer.current);
   retryTimer.current=null;
  }
  previousForeground.current=foreground;
  previousInWindow.current=inWindow;
 },[onProgress,paused,playing,foreground,inWindow]);
 useEffect(()=>()=>{if(retryTimer.current){clearTimeout(retryTimer.current);retryTimer.current=null;}},[]);
 const handleVideoError=(reason?:FeedVideoErrorReason)=>{
  if(!callbacks.current.foreground||!callbacks.current.inWindow)return;
  if(reason==="timeout"||reason==="seek"){
   if(retryTimer.current){clearTimeout(retryTimer.current);retryTimer.current=null;}
   setFailed(true);
   return;
  }
  if(retryTimer.current)return;
  if(transientRetryBudget.current>0){
   const retryIndex=VIDEO_TRANSIENT_RETRY_DELAYS_MS.length-transientRetryBudget.current;
   const delayMs=VIDEO_TRANSIENT_RETRY_DELAYS_MS[retryIndex]??VIDEO_TRANSIENT_RETRY_DELAYS_MS[VIDEO_TRANSIENT_RETRY_DELAYS_MS.length-1]!;
   transientRetryBudget.current-=1;
   retryTimer.current=setTimeout(()=>{
    retryTimer.current=null;
    if(callbacks.current.foreground&&callbacks.current.inWindow){setFailed(false);setAttempt(v=>v+1);}
   },delayMs);
   return;
  }
  setFailed(true);
 };
 const remember=(nextPaused:boolean)=>{if(playbackMemory){if(playbackMemory.size>=100&&!playbackMemory.has(identity))playbackMemory.delete(playbackMemory.keys().next().value!);playbackMemory.set(identity,{paused:nextPaused,position:position.current});}};
 useEffect(()=>{const animation=Animated.timing(opacity,{toValue:paused?0.65:0,duration:reducedMotion?0:motion.quickFeedback,useNativeDriver:true});animation.start();return()=>animation.stop();},[opacity,paused,reducedMotion]);
 useEffect(()=>{if(!playing)onProgress?.(position.current,false);},[playing,onProgress]);
 useEffect(()=>{
  if(current!==false||!callbacks.current.paused)return;
  setPaused(false);
  if(!playbackMemory.has(identity)&&playbackMemory.size>=100)playbackMemory.delete(playbackMemory.keys().next().value!);
  playbackMemory.set(identity,{paused:false,position:position.current});
 },[current,identity,playbackMemory]);
 const progress=(next:number,actuallyPlaying:boolean)=>{if(actuallyPlaying)transientRetryBudget.current=VIDEO_TRANSIENT_RETRY_DELAYS_MS.length;if(Number.isFinite(next)&&next>=0)position.current=next;remember(callbacks.current.paused);callbacks.current.onProgress?.(next,actuallyPlaying&&callbacks.current.playing);};
 const message=!Video?mediaCopy.video.unavailable:!content.videoUrl?mediaCopy.video.missing:failed?mediaCopy.video.retry:"";
 return <>
  {content.coverUrl?<RemoteImage uri={content.coverUrl} label={content.title} usage="display" resizeMode={content.kind==="product"?"contain":"cover"} dark loader="logo" style={StyleSheet.absoluteFill}/>:<View style={styles.missing}><Text style={styles.muted}>{discoverMessages.coverMissing}</Text></View>}
  {mountPlayer?<MountedVideo key={`${content.videoUrl}:${attempt}`} Video={Video} uri={content.videoUrl!} playing={playing} initialPositionSeconds={playbackMemory.get(identity)?.position??0} onProgress={progress} onError={handleVideoError} onVisible={()=>{setVisibleMountToken(mountToken);}}/>:null}
  {(isVideo&&Video&&content.videoUrl)||onFeedback?<Pressable testID="story-media-control" style={StyleSheet.absoluteFill} accessibilityRole={isVideo?"button":"image"}
   accessibilityLabel={isVideo?failed?mediaCopy.video.retry:paused?mediaCopy.video.play:mediaCopy.video.pause:content.title}
   accessibilityActions={onFeedback?[{name:"recommendation-feedback",label:discoverMessages.notInterested}]:undefined}
   onAccessibilityAction={event=>{if(event.nativeEvent.actionName==="recommendation-feedback")onFeedback?.();}}
   onLongPress={onFeedback}
   onPress={()=>{if(!isVideo||!Video||!content.videoUrl)return;if(failed){if(retryTimer.current){clearTimeout(retryTimer.current);retryTimer.current=null;}transientRetryBudget.current=1;setFailed(false);setAttempt(v=>v+1);}else{const next=!paused;setPaused(next);remember(next);if(next)onProgress?.(position.current,false);}}}/>:null}
  {showBufferingBar?<VideoBufferingBar bottom={bufferBottomOffset} reducedMotion={reducedMotion}/>:null}
  {mountPlayer&&active&&!obscured?<Animated.View testID="story-paused-indicator" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.playIndicator,{opacity}]}><AppIcon name="play" size={64} color={colors.inverse}/></Animated.View>:null}
  {isVideo&&message?<View pointerEvents="none" style={styles.noticeWrap}><View style={styles.noticePill}>{failed?<OutlineIcon name="repeat" size={14} color={colors.inverse}/>:null}<Text style={styles.noticeText}>{message}</Text></View></View>:null}
 </>;
}
/** Product videos open on a black frame and fade in over ~0.1 s (2026-11-04, every feed video's frame 0 is black).
 * A preloaded neighbour sits on that frame, so the cover stays on top until playback has really moved past it. */
export const REVEAL_POSITION_SECONDS = 0.15;
export const REVEAL_PLAYING_MS = 250;
export const BUFFERING_BAR_DELAY_MS = 350;
const VIDEO_TRANSIENT_RETRY_DELAYS_MS = [500, 1500] as const;
/** Resume position is captured once per native mount, so progress cannot replace the source. */
function MountedVideo({Video,initialPositionSeconds,onProgress,onVisible,playing,...props}:Omit<FeedVideoProps,"style"|"onReady">&{Video:ComponentType<FeedVideoProps>;onVisible?:()=>void}) {
 const [initialPosition]=useState(initialPositionSeconds);
 const [rendered,setRendered]=useState(false);
 // A resumed video starts mid-clip, not on the black opening frame.
 const [revealed,setRevealed]=useState((initialPosition??0)>REVEAL_POSITION_SECONDS);
 const visible=rendered&&revealed;
 useEffect(()=>{if(visible)onVisible?.();},[visible,onVisible]);
 useEffect(()=>{
  if(revealed||!rendered||!playing)return;
  const timer=setTimeout(()=>setRevealed(true),REVEAL_PLAYING_MS);
  return()=>clearTimeout(timer);
 },[revealed,rendered,playing]);
 const progress=(position:number,actuallyPlaying:boolean)=>{
  // On iOS expo-video, a hidden VideoView can miss onFirstFrameRender; real playback progress past
  // the opening frame is authoritative proof that video frames are decoding and safe to reveal.
  if(actuallyPlaying&&(position>=REVEAL_POSITION_SECONDS||revealed)){
   if(!rendered)setRendered(true);
   if(!revealed)setRevealed(true);
  }
  onProgress?.(position,actuallyPlaying);
 };
 return <Video {...props} playing={playing} onProgress={progress} initialPositionSeconds={initialPosition} style={[StyleSheet.absoluteFill,{opacity:visible?1:0}]} onReady={()=>setRendered(true)}/>;
}
function VideoBufferingBar({bottom,reducedMotion}:{readonly bottom:number;readonly reducedMotion:boolean}) {
 const [pulse]=useState(()=>new Animated.Value(0));
 useEffect(()=>{
  if(reducedMotion)return;
  pulse.setValue(0);
  const loop=Animated.loop(Animated.timing(pulse,{toValue:1,duration:1350,easing:Easing.linear,useNativeDriver:true,isInteraction:false}));
  loop.start();
  return()=>loop.stop();
 },[pulse,reducedMotion]);
 const scaleX=reducedMotion?0.6:pulse.interpolate({inputRange:[0,0.5,1],outputRange:[0.14,0.92,0.14]});
 const barOpacity=reducedMotion?0.7:pulse.interpolate({inputRange:[0,0.5,1],outputRange:[0.35,0.95,0.35]});
 return <View pointerEvents="none" accessible accessibilityRole="progressbar" accessibilityLabel="视频加载中" testID="story-video-buffering-bar" style={[styles.bufferingTrack,{bottom}]}>
  <Animated.View style={[styles.bufferingGlow,{opacity:barOpacity,transform:[{scaleX}]}]}/>
 </View>;
}
const styles=StyleSheet.create({
 noticeWrap:{...StyleSheet.absoluteFill,alignItems:"center",justifyContent:"center",paddingHorizontal:spacing.lg},
 noticePill:{flexDirection:"row",alignItems:"center",gap:spacing.xs,paddingHorizontal:spacing.md,paddingVertical:10,borderRadius:radii.pill,backgroundColor:"rgba(16,18,24,0.72)",borderWidth:StyleSheet.hairlineWidth,borderColor:"rgba(255,255,255,0.22)"},
 noticeText:{...typography.small,color:colors.inverse,fontWeight:"600"},
 bufferingTrack:{position:"absolute",left:0,right:0,height:3,zIndex:12,alignItems:"center",justifyContent:"center",backgroundColor:"rgba(255,255,255,0.12)"},
 bufferingGlow:{width:"100%",height:2.5,borderRadius:2,backgroundColor:"rgba(255,255,255,0.94)"},
 missing:{...StyleSheet.absoluteFill,alignItems:"center",justifyContent:"center"},muted:{...typography.small,color:colors.inverseMuted},
 playIndicator:{...StyleSheet.absoluteFill,alignItems:"center",justifyContent:"center"},
});
