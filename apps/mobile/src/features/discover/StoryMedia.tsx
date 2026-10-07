import { useState, type ComponentType } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useConsumerMedia, type FeedVideoProps } from "../../platform/media/consumerMediaRuntime.tsx";
import { useScreenActivity } from "../../platform/navigation/ScreenFocus.tsx";
import { mediaCopy } from "../../shared/messages/media.zh-CN.ts";
import { colors, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import type { PublicContent } from "../../shared/content/publicContentTypes.ts";
import { discoverMessages } from "./discoverMessages.ts";

export function StoryMedia({ content, inWindow, active, obscured }: {
  content: PublicContent; inWindow: boolean; active: boolean; obscured: boolean;
}) {
  const { Video } = useConsumerMedia();
  const foreground = useScreenActivity();
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const isVideo = content.kind === "video";
  const mountPlayer = isVideo && Video !== null && !!content.videoUrl && inWindow && foreground && !failed;
  const message = !Video ? mediaCopy.video.unavailable : !content.videoUrl ? mediaCopy.video.missing : failed ? mediaCopy.video.retry : "";
  return <>
    {content.coverUrl ? <RemoteImage uri={content.coverUrl} label={content.title} resizeMode={content.kind === "product" ? "contain" : "cover"} dark style={StyleSheet.absoluteFill} />
      : <View style={styles.missing}><Text style={styles.muted}>{discoverMessages.coverMissing}</Text></View>}
    {mountPlayer ? <MountedVideo key={`${content.videoUrl}:${attempt}`} Video={Video} uri={content.videoUrl!} playing={active && !obscured && !paused} onError={() => setFailed(true)} /> : null}
    {isVideo && Video && content.videoUrl ? <Pressable style={StyleSheet.absoluteFill} accessibilityRole="button" accessibilityLabel={failed ? mediaCopy.video.retry : paused ? mediaCopy.video.play : mediaCopy.video.pause}
      onPress={() => { if (failed) { setFailed(false); setAttempt(value => value + 1); } else setPaused(value => !value); }} /> : null}
    {isVideo && message ? <Text pointerEvents="none" style={styles.notice}>{message}</Text> : null}
  </>;
}
/** First-frame state belongs to this native instance, not to a row kept across backgrounding. */
function MountedVideo({ Video, uri, playing, onError }: { Video: ComponentType<FeedVideoProps>; uri: string; playing: boolean; onError: () => void }) {
  const [ready, setReady] = useState(false);
  return <Video uri={uri} playing={playing} style={[StyleSheet.absoluteFill, { opacity: ready ? 1 : 0 }]} onReady={() => setReady(true)} onError={onError} />;
}
const styles = StyleSheet.create({
  notice: { ...typography.small, color: colors.inverse, padding: spacing.md, marginTop: touchTargets.minimum + spacing.xs },
  missing: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center" },
  muted: { ...typography.small, color: colors.inverseMuted },
});
