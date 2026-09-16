import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { colors, spacing, touchTargets, typography } from "../theme/tokens.ts";
import { mediaMessages as copy } from "../messages/media.ts";

type Props = {
  uri: string; label: string; style?: StyleProp<ViewStyle>; resizeMode?: "contain" | "cover"; dark?: boolean;
};
/** Public media only. Private generated images retain their authenticated expiry boundary. */
export function RemoteImage({ uri, label, style, resizeMode = "contain", dark = false }: Props) {
  return <RemoteImageAttempt key={uri} uri={uri} label={label} style={style} resizeMode={resizeMode} dark={dark} />;
}

function RemoteImageAttempt({ uri, label, style, resizeMode, dark }: Props) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const foreground = dark ? colors.inverse : colors.muted;
  useEffect(() => {
    if (status !== "loading" || !size.width || !size.height) return;
    const timer = setTimeout(() => setStatus("error"), 20_000);
    return () => clearTimeout(timer);
  }, [status, attempt, size.width, size.height]);
  return <View style={[styles.frame, style]} onLayout={event => {
    const { width, height } = event.nativeEvent.layout;
    setSize(prior => prior.width === width && prior.height === height ? prior : { width, height });
  }}>
    {size.width > 0 && size.height > 0 ? <Image key={attempt} accessibilityLabel={label} source={{ uri }} resizeMode={resizeMode}
      onLoad={() => setStatus("ready")} onError={() => setStatus("error")}
      style={[styles.image, size]} /> : null}
    {status !== "ready" ? <View style={styles.state} accessibilityLiveRegion="polite">
      {status === "loading" ? <><ActivityIndicator color={foreground} /><Text style={[styles.label, { color: foreground }]}>{copy.loading}</Text></>
        : <><Text style={[styles.label, { color: foreground }]}>{copy.failed}</Text><Pressable accessibilityRole="button" accessibilityLabel={`${copy.retry}：${label}`}
          onPress={event => { event.stopPropagation(); setStatus("loading"); setAttempt(value => value + 1); }} style={styles.retry}><Text style={[styles.label, { color: foreground }]}>{copy.retry}</Text></Pressable></>}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  frame: { overflow: "hidden" }, image: { position: "absolute", top: 0, left: 0 },
  state: { ...StyleSheet.absoluteFill, alignItems: "center", justifyContent: "center", gap: spacing.xs },
  label: { ...typography.small, textAlign: "center" }, retry: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, justifyContent: "center" },
});
