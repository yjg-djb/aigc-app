import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import type { CommerceMutationFeedback } from "./useCommerceMutationController.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

export function CartMutationFeedbackView({ feedback, onAuthenticate, onRetry }: {
  readonly feedback: CommerceMutationFeedback;
  readonly onAuthenticate: () => void;
  readonly onRetry: () => void;
}) {
  if (feedback.status === "idle" || feedback.status === "submitting") return null;
  if (feedback.status === "success") {
    return <View accessibilityLiveRegion="polite" style={[styles.banner, styles.success]}><Text style={styles.title}>{feedback.message}</Text></View>;
  }

  const recovery = feedback.retryPolicy === "same-key"
    ? "请重试确认上次操作结果。"
    : feedback.retryPolicy === "refresh"
      ? (feedback.authorityRefreshed
          ? "购物车已更新，请重新操作。"
          : feedback.authorityRefreshFailure?.status === "authentication-required"
            ? "请重新登录后刷新购物车。"
            : "购物车刷新失败，请重试。")
      : feedback.retryPolicy === "sign-in"
        ? "请重新登录。"
        : "请修正问题后再试。";
  const refreshFailure = feedback.authorityRefreshFailure;
  const requiresAuthentication = feedback.retryPolicy === "sign-in" || refreshFailure?.status === "authentication-required";

  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.banner, styles.error]}>
      <Text style={styles.title}>{feedback.message}</Text>
      <Text style={styles.body}>{recovery}</Text>
      <ProblemReference code={feedback.code} traceId={feedback.traceId} style={styles.meta} />
      {refreshFailure ? <><Text style={styles.meta}>刷新失败：{refreshFailure.message}</Text><ProblemReference code={refreshFailure.code} traceId={refreshFailure.traceId} style={styles.meta} /></> : null}
      {feedback.retryPolicy === "same-key"
        ? <Pressable accessibilityHint="重试上次操作并核对购物车" accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>重试</Text></Pressable>
        : requiresAuthentication
          ? <Pressable accessibilityRole="button" onPress={onAuthenticate} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>重新登录</Text></Pressable>
          : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm },
  success: { borderColor: colors.teal, backgroundColor: colors.infoSoft },
  error: { borderColor: colors.rose, backgroundColor: colors.roseSoft },
  title: { ...typography.small, color: colors.ink, fontWeight: "800" },
  body: { ...typography.utility, color: colors.secondaryInk, marginTop: spacing.xxs },
  meta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  action: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  actionText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  pressed: { opacity: 0.68 },
});
