import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";

export function CanvasGenerationStatus({ loading, busy, error, task, uncertain, onReload }: {
  loading: boolean; busy: boolean; error: string | null; task: AgentTask | null; uncertain: boolean; onReload: () => void;
}) {
  const message = error ?? (loading ? copy.loading : uncertain && !busy ? copy.receiptUnknown : busy ? copy.submitting : task ? copy[task.state] : "");
  if (!message) return null;
  return <View accessibilityLiveRegion="polite" style={styles.status}>
    <Text style={styles.text}>{message}</Text>
    {error || uncertain && !busy ? <Pressable accessibilityRole="button" onPress={onReload} style={styles.retry}><Text style={styles.text}>{copy.retryRead}</Text></Pressable> : null}
  </View>;
}
const styles = StyleSheet.create({
  status: { backgroundColor: colors.surface, borderRadius: radii.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  text: { ...typography.small, color: colors.ink, flexShrink: 1 },
  retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xs },
});
