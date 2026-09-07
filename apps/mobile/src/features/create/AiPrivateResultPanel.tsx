import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from "react-native";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { useAiPrivateResult } from "./useAiPrivateResult.ts";

const copy = zhCN.aiPrivateResult;
export function AiPrivateResultPanel({ binding, generationId }: { readonly binding: string; readonly generationId: string }) {
  const result = useAiPrivateResult(binding, generationId), { phase, dataUri } = result.state;
  const busy = phase === "loading" || phase === "deleting";
  return <View style={styles.card}>
    <Text accessibilityRole="header" style={styles.title}>{copy.title}</Text>
    <Text accessibilityLiveRegion="polite" style={styles.body}>{copy.states[phase]}</Text>
    {busy ? <ActivityIndicator accessibilityLabel={copy.states[phase]} color={colors.teal} /> : null}
    {phase === "ready" && dataUri ? <Image source={{ uri: dataUri }} resizeMode="contain" accessibilityLabel={copy.imageLabel} style={styles.image} onError={result.imageFailed} /> : null}
    {phase === "confirming" ? <><Text style={styles.body}>{copy.confirmBody}</Text><Action label={copy.confirm} onPress={result.remove} /><Action label={copy.cancel} onPress={result.cancelRemoval} secondary /></>
      : phase === "unknown" ? <Action label={copy.retryRemoval} onPress={result.remove} />
        : phase !== "revoked" ? <><Action label={phase === "ready" ? copy.refresh : copy.load} onPress={result.load} disabled={busy} /><Action label={copy.remove} onPress={result.askRemoval} disabled={busy} secondary /></> : null}
    <Text style={styles.small}>{copy.scope}</Text>
  </View>;
}
function Action({ label, onPress, disabled = false, secondary = false }: { readonly label: string; readonly onPress: () => void; readonly disabled?: boolean; readonly secondary?: boolean }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, secondary && styles.secondary, disabled && styles.disabled, pressed && styles.pressed]}><Text style={[styles.actionText, secondary && styles.secondaryText]}>{label}</Text></Pressable>;
}
const styles = StyleSheet.create({
  card: { padding: spacing.lg, gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.xl },
  title: { ...typography.heading, color: colors.ink }, body: { ...typography.body, color: colors.muted }, small: { ...typography.small, color: colors.muted },
  image: { width: "100%", aspectRatio: 1, borderRadius: radii.sm, backgroundColor: colors.softFill },
  action: { minHeight: touchTargets.minimum, padding: spacing.sm, alignItems: "center", justifyContent: "center", backgroundColor: colors.ink, borderRadius: radii.pill },
  actionText: { ...typography.body, color: colors.inverse, fontWeight: "700", textAlign: "center" }, secondary: { backgroundColor: colors.softFill }, secondaryText: { color: colors.ink }, disabled: { opacity: 0.45 }, pressed: { opacity: 0.78 },
});
