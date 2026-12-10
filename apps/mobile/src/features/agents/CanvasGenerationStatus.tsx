import { taskProgressLabel } from "./generationProgress.ts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { canvasFailureHeld } from "./useAgentWorkspace";
import { canvasTaskFailureMessage } from "./canvasTaskFeedback.ts";

/** Only actionable failures use the existing canvas overlay. Progress never adds a layout row. */
export function CanvasGenerationStatus({ busy, error, primaryError, task, uncertain, onReload, onTaskReload = onReload, showProgress = false, onCancel, awaitingNewTask = false, primaryErrorCanReload = true, onOpenRealName }: {
  loading: boolean; busy: boolean; error: string | null; task: AgentTask | null; uncertain: boolean; onReload: () => void;
  showProgress?: boolean; onCancel?: () => void; onTaskReload?: () => void; primaryError?: string | null;
  awaitingNewTask?: boolean; primaryErrorCanReload?: boolean; onOpenRealName?: () => void;
}) {
  const [dismissed, setDismissed] = useState("");
  const heldFailure = canvasFailureHeld(task);
  const progress = showProgress && !awaitingNewTask ? taskProgressLabel(task) : null;
  const terminal = !awaitingNewTask && task && ["failed", "unavailable", "cancelled"].includes(task.state);
  const taskFailure = heldFailure || !primaryError && terminal;
  // A new command's explicit rejection must not be hidden by an older task.
  // Unrelated preview errors, in contrast, never mask the task's terminal state.
  const message = heldFailure ? copy.failureHeld : primaryError ?? (terminal ? canvasTaskFailureMessage(task) ?? copy[task!.state] : error ?? (uncertain ? copy.confirmingSubmission : progress));
  const showRealNameCta = Boolean(onOpenRealName && message && /实名认证|免费 AI 次数|AI_MONTHLY_IDENTITY_QUOTA_EXCEEDED/u.test(message));
  const canReload = !showRealNameCta && (taskFailure || (primaryError ? primaryErrorCanReload : !!error || uncertain && !busy));
  const key = `${task?.id ?? ""}:${task?.state ?? ""}:${message}`;
  if (!message || dismissed === key) return null;
  return <View accessibilityLiveRegion="polite" style={styles.status}>
    <Text style={styles.text}>{message}</Text>
    {showRealNameCta ? <Pressable accessibilityRole="button" onPress={onOpenRealName} style={styles.cta}><Text style={styles.ctaText}>去实名认证</Text></Pressable> : null}
    {canReload ? <Pressable accessibilityRole="button" onPress={taskFailure ? onTaskReload : onReload} style={styles.retry}><Text style={styles.text}>{copy.retryRead}</Text></Pressable> : null}
    {onCancel && task?.canCancel ? <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel} style={styles.retry}><Text style={styles.text}>{copy.cancelWaiting}</Text></Pressable> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={taskFailure || primaryError || error || uncertain ? copy.dismissError : copy.dismissStatus} onPress={() => setDismissed(key)} style={styles.retry}><OutlineIcon name="close" size={20} /></Pressable>
  </View>;
}
const styles = StyleSheet.create({
  status: { position: "absolute", top: touchTargets.minimum + spacing.md, left: spacing.md, right: spacing.md, zIndex: 3, backgroundColor: colors.glass, borderRadius: radii.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  text: { ...typography.small, color: colors.ink, flexShrink: 1 },
  retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xs },
  cta: { minHeight: 32, justifyContent: "center", paddingHorizontal: spacing.sm, borderRadius: radii.pill, backgroundColor: colors.ink },
  ctaText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
});
