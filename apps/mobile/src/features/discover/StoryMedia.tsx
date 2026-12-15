import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { Animated, Pressable, StyleSheet, Text, View } from "react-native";
import { useConsumerMedia, type FeedVideoProps } from "../../platform/media/consumerMediaRuntime.tsx";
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

export function StoryMedia({ content, inWindow, active, current, obscured, memory, onProgress, onFeedback }: {
 content:PublicContent;inWindow:boolean;active:boolean;obscured:boolean;memory?:FeedPlaybackMemory;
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
 const [lastForeground,setLastForeground]=useState(foreground);
 const previousForeground=useRef(foreground);
 const resumeRetryBudget=useRef(0);
 const resumeRetryTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
 if(lastForeground!==foreground){
  setLastForeground(foreground);
  if(foreground&&failed){setFailed(false);setAttempt(v=>v+1);}
 }
 const [opacity]=useState(()=>new Animated.Value(paused?0.65:0));
 const position=useRef(playbackMemory.get(identity)?.position??0);
 const isVideo=content.kind==="video";
 const mountPlayer=isVideo&&Video!==null&&!!content.videoUrl&&inWindow&&foreground&&!failed;
 const playing=active&&!obscured&&!paused&&foreground;
 const callbacks=useRef({onProgress,paused,playing,foreground});
 useLayoutEffect(()=>{
  callbacks.current={onProgress,paused,playing,foreground};
  if(!previousForeground.current&&foreground)resumeRetryBudget.current=VIDEO_RESUME_RETRY_DELAYS_MS.length;
  previousForeground.current=foreground;
 },[onProgress,paused,playing,foreground]);
 useEffect(()=>()=>{if(resumeRetryTimer.current){clearTimeout(resumeRetryTimer.current);resumeRetryTimer.current=null;}},[]);
 const handleVideoError=()=>{
  if(!callbacks.current.foreground)return;
  if(resumeRetryBudget.current>0){
   const retryIndex=VIDEO_RESUME_RETRY_DELAYS_MS.length-resumeRetryBudget.current;
   const delayMs=VIDEO_RESUME_RETRY_DELAYS_MS[retryIndex]??VIDEO_RESUME_RETRY_DELAYS_MS[VIDEO_RESUME_RETRY_DELAYS_MS.length-1]!;
   resumeRetryBudget.current-=1;
   if(resumeRetryTimer.current)clearTimeout(resumeRetryTimer.current);
   resumeRetryTimer.current=setTimeout(()=>{
    resumeRetryTimer.current=null;
    if(callbacks.current.foreground){setFailed(false);setAttempt(v=>v+1);}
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
 const progress=(next:number,actuallyPlaying:boolean)=>{if(actuallyPlaying)resumeRetryBudget.current=0;if(Number.isFinite(next)&&next>=0)position.current=next;remember(callbacks.current.paused);callbacks.current.onProgress?.(next,actuallyPlaying&&callbacks.current.playing);};
 const message=!Video?mediaCopy.video.unavailable:!content.videoUrl?mediaCopy.video.missing:failed?mediaCopy.video.retry:"";
 return <>
  {content.coverUrl?<RemoteImage uri={content.coverUrl} label={content.title} usage="display" resizeMode={content.kind==="product"?"contain":"cover"} dark loader="logo" style={StyleSheet.absoluteFill}/>:<View style={styles.missing}><Text style={styles.muted}>{discoverMessages.coverMissing}</Text></View>}
  {mountPlayer?<MountedVideo key={`${content.videoUrl}:${attempt}`} Video={Video} uri={content.videoUrl!} playing={playing} initialPositionSeconds={playbackMemory.get(identity)?.position??0} onProgress={progress} onError={handleVideoError}/>:null}
  {(isVideo&&Video&&content.videoUrl)||onFeedback?<Pressable testID="story-media-control" style={StyleSheet.absoluteFill} accessibilityRole={isVideo?"button":"image"}
   accessibilityLabel={isVideo?failed?mediaCopy.video.retry:paused?mediaCopy.video.play:mediaCopy.video.pause:content.title}
   accessibilityActions={onFeedback?[{name:"recommendation-feedback",label:discoverMessages.notInterested}]:undefined}
   onAccessibilityAction={event=>{if(event.nativeEvent.actionName==="recommendation-feedback")onFeedback?.();}}
   onLongPress={onFeedback}
   onPress={()=>{if(!isVideo||!Video||!content.videoUrl)return;if(failed){setFailed(false);setAttempt(v=>v+1);}else{const next=!paused;setPaused(next);remember(next);if(next)onProgress?.(position.current,false);}}}/>:null}
  {mountPlayer&&active&&!obscured?<Animated.View testID="story-paused-indicator" pointerEvents="none" accessible={false} importantForAccessibility="no-hide-descendants" style={[styles.playIndicator,{opacity}]}><AppIcon name="play" size={64} color={colors.inverse}/></Animated.View>:null}
  {isVideo&&message?<View pointerEvents="none" style={styles.noticeWrap}><View style={styles.noticePill}>{failed?<OutlineIcon name="repeat" size={14} color={colors.inverse}/>:null}<Text style={styles.noticeText}>{message}</Text></View></View>:null}
 </>;
}
/** Product videos open on a black frame and fade in over ~0.1 s (2026-11-04, every feed video's frame 0 is black).
 * A preloaded neighbour sits on that frame, so the cover stays on top until playback has really moved past it. */
export const REVEAL_POSITION_SECONDS = 0.15;
export const REVEAL_PLAYING_MS = 250;
const VIDEO_RESUME_RETRY_DELAYS_MS = [900, 2200] as const;
/** Resume position is captured once per native mount, so progress cannot replace the source. */
function MountedVideo({Video,initialPositionSeconds,onProgress,playing,...props}:Omit<FeedVideoProps,"style"|"onReady">&{Video:ComponentType<FeedVideoProps>}) {
 const [initialPosition]=useState(initialPositionSeconds);
 const [rendered,setRendered]=useState(false);
 // A resumed video starts mid-clip, not on the black opening frame.
 const [revealed,setRevealed]=useState((initialPosition??0)>REVEAL_POSITION_SECONDS);
 useEffect(()=>{
  if(revealed||!rendered||!playing)return;
  const timer=setTimeout(()=>setRevealed(true),REVEAL_PLAYING_MS);
  return()=>clearTimeout(timer);
 },[revealed,rendered,playing]);
 const progress=(position:number,actuallyPlaying:boolean)=>{
  if(!revealed&&rendered&&actuallyPlaying&&position>=REVEAL_POSITION_SECONDS)setRevealed(true);
  onProgress?.(position,actuallyPlaying);
 };
 return <Video {...props} playing={playing} onProgress={progress} initialPositionSeconds={initialPosition} style={[StyleSheet.absoluteFill,{opacity:rendered&&revealed?1:0}]} onReady={()=>setRendered(true)}/>;
}
const styles=StyleSheet.create({
 noticeWrap:{...StyleSheet.absoluteFill,alignItems:"center",justifyContent:"center",paddingHorizontal:spacing.lg},
 noticePill:{flexDirection:"row",alignItems:"center",gap:spacing.xs,paddingHorizontal:spacing.md,paddingVertical:10,borderRadius:radii.pill,backgroundColor:"rgba(16,18,24,0.72)",borderWidth:StyleSheet.hairlineWidth,borderColor:"rgba(255,255,255,0.22)"},
 noticeText:{...typography.small,color:colors.inverse,fontWeight:"600"},
 missing:{...StyleSheet.absoluteFill,alignItems:"center",justifyContent:"center"},muted:{...typography.small,color:colors.inverseMuted},
 playIndicator:{...StyleSheet.absoluteFill,alignItems:"center",justifyContent:"center"},
});
