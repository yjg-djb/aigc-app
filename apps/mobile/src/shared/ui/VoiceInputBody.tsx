import { Pressable, StyleSheet, Text, View } from "react-native";
import { mediaCopy } from "../messages/media.zh-CN.ts";
import { colors, radii, spacing, touchTargets, typography } from "../theme/tokens.ts";
import { openApplicationSettings } from "../../platform/media/openApplicationSettings.ts";
import type { useVoiceInput } from "../../platform/media/useVoiceInput.ts";
const copy = mediaCopy.voice;
export function VoiceInputBody({ controller }: { controller: ReturnType<typeof useVoiceInput> }) {
  const { state, start, finish } = controller;
  const waiting = state.status === "starting" || state.status === "processing";
  const denied = state.status === "failed" && state.code === "permission-denied";
  return <View style={styles.body}>
    <Text accessibilityLiveRegion="polite" style={styles.title}>{state.status === "listening" ? copy.listening : state.status === "processing" ? copy.processing : copy.permission}</Text>
    <Text accessibilityLiveRegion="polite" style={styles.text}>{state.status === "failed" ? copy.errors[state.code] : copy.disclosure}</Text>
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: waiting, busy: waiting }} disabled={waiting}
      onPress={() => state.status === "listening" ? finish() : void start()} style={({ pressed }) => [styles.action, pressed && { opacity: 0.65 }]}>
      <Text style={styles.label}>{state.status === "listening" ? copy.finish : state.status === "failed" ? copy.retry : copy.start}</Text>
    </Pressable>
    {denied ? <Pressable accessibilityRole="button" onPress={() => void openApplicationSettings()} style={({ pressed }) => [styles.action, pressed && { opacity: 0.65 }]}><Text style={styles.label}>{copy.settings}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  body: { padding: spacing.md, gap: spacing.sm },
  title: { ...typography.heading, color: colors.ink, textAlign: "center" },
  text: { ...typography.body, color: colors.muted, textAlign: "center" },
  action: { minHeight: touchTargets.minimum, borderRadius: radii.pill, borderColor: colors.line, borderWidth: 1, alignItems: "center", justifyContent: "center", padding: spacing.sm },
  label: { ...typography.label, color: colors.ink },
});
