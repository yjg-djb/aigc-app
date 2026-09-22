import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { canvasFailureHeld } from "./useAgentWorkspace";

/** Only actionable failures use the existing canvas overlay. Progress never adds a layout row. */
export function CanvasGenerationStatus({ busy, error, task, uncertain, onReload, showProgress = false, onCancel }: {
  loading: boolean; busy: boolean; error: string | null; task: AgentTask | null; uncertain: boolean; onReload: () => void;
  showProgress?: boolean; onCancel?: () => void;
}) {
  const [dismissed, setDismissed] = useState("");
  const heldFailure = canvasFailureHeld(task);
  const progress = showProgress && task && ["queued", "processing", "delivering", "needs_review"].includes(task.state)
    ? copy[task.state] : "";
  const message = heldFailure ? copy.failureHeld : error ?? (uncertain && !busy ? copy.receiptUnknown : task && ["failed", "unavailable", "cancelled"].includes(task.state) ? copy[task.state] : progress);
  const key = `${task?.id ?? ""}:${task?.state ?? ""}:${message}`;
  if (!message || dismissed === key) return null;
  return <View accessibilityLiveRegion="polite" style={styles.status}>
    <Text style={styles.text}>{message}</Text>
    {heldFailure || error || uncertain && !busy ? <Pressable accessibilityRole="button" onPress={onReload} style={styles.retry}><Text style={styles.text}>{copy.retryRead}</Text></Pressable> : null}
    {onCancel && task?.canCancel ? <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel} style={styles.retry}><Text style={styles.text}>{copy.cancelWaiting}</Text></Pressable> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={copy.dismissError} onPress={() => setDismissed(key)} style={styles.retry}><OutlineIcon name="close" size={20} /></Pressable>
  </View>;
}
const styles = StyleSheet.create({
  status: { position: "absolute", top: touchTargets.minimum + spacing.md, left: spacing.md, right: spacing.md, zIndex: 3, backgroundColor: colors.glass, borderRadius: radii.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  text: { ...typography.small, color: colors.ink, flexShrink: 1 },
  retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xs },
});
