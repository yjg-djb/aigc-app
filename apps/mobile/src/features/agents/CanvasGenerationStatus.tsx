import { taskProgressLabel } from "./generationProgress.ts";
import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { AgentTask } from "../../shared/ai/agentClient/index.ts";
import { aiCanvasCopy as copy } from "../../shared/messages/aiCanvas.ts";
import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { canvasFailureHeld } from "./useAgentWorkspace";

/** Only actionable failures use the existing canvas overlay. Progress never adds a layout row. */
export function CanvasGenerationStatus({ busy, error, primaryError, task, uncertain, onReload, onTaskReload = onReload, showProgress = false, onCancel, awaitingNewTask = false, primaryErrorCanReload = true }: {
  loading: boolean; busy: boolean; error: string | null; task: AgentTask | null; uncertain: boolean; onReload: () => void;
  showProgress?: boolean; onCancel?: () => void; onTaskReload?: () => void; primaryError?: string | null;
  awaitingNewTask?: boolean; primaryErrorCanReload?: boolean;
}) {
  const [dismissed, setDismissed] = useState("");
  const heldFailure = canvasFailureHeld(task);
  const progress = showProgress && !awaitingNewTask ? taskProgressLabel(task) : null;
  const terminal = !awaitingNewTask && task && ["failed", "unavailable", "cancelled"].includes(task.state);
  const taskFailure = heldFailure || !primaryError && terminal;
  const referenceFailure = task?.reason === "AI_DESIGNER_REFERENCE_UNAVAILABLE"
    ? task.billing.state === "released" ? copy.referenceUnavailableReleased : copy.referenceUnavailable : null;
  const reviewFailure = task?.reason === "AI_AGENT_OUTPUT_REVIEW_UNAVAILABLE"
    ? task.billing.state === "released" ? copy.outputReviewUnavailableReleased : copy.outputReviewUnavailable : null;
  const upstreamFailure = task?.reason === "AI_AGENT_UPSTREAM_FAILED" ? copy.upstreamFailed : null;
  // A new command's explicit rejection must not be hidden by an older task.
  // Unrelated preview errors, in contrast, never mask the task's terminal state.
  const message = heldFailure ? copy.failureHeld : primaryError ?? (terminal ? referenceFailure ?? reviewFailure ?? upstreamFailure ?? copy[task!.state] : error ?? (uncertain ? copy.confirmingSubmission : progress));
  const canReload = taskFailure || (primaryError ? primaryErrorCanReload : !!error || uncertain && !busy);
  const key = `${task?.id ?? ""}:${task?.state ?? ""}:${message}`;
  if (!message || dismissed === key) return null;
  return <View accessibilityLiveRegion="polite" style={styles.status}>
    <Text style={styles.text}>{message}</Text>
    {canReload ? <Pressable accessibilityRole="button" onPress={taskFailure ? onTaskReload : onReload} style={styles.retry}><Text style={styles.text}>{copy.retryRead}</Text></Pressable> : null}
    {onCancel && task?.canCancel ? <Pressable accessibilityRole="button" disabled={busy} onPress={onCancel} style={styles.retry}><Text style={styles.text}>{copy.cancelWaiting}</Text></Pressable> : null}
    <Pressable accessibilityRole="button" accessibilityLabel={taskFailure || primaryError || error || uncertain ? copy.dismissError : copy.dismissStatus} onPress={() => setDismissed(key)} style={styles.retry}><OutlineIcon name="close" size={20} /></Pressable>
  </View>;
}
const styles = StyleSheet.create({
  status: { position: "absolute", top: touchTargets.minimum + spacing.md, left: spacing.md, right: spacing.md, zIndex: 3, backgroundColor: colors.glass, borderRadius: radii.md, paddingHorizontal: spacing.sm, paddingVertical: spacing.xxs, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  text: { ...typography.small, color: colors.ink, flexShrink: 1 },
  retry: { minHeight: touchTargets.minimum, justifyContent: "center", paddingHorizontal: spacing.xs },
});
