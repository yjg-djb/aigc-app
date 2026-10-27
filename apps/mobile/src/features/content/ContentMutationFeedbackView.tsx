import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { ContentMutationFeedback } from "./useContentMutationController.ts";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

export function ContentMutationFeedbackView({ feedback, onAuthenticate, onRetry }: {
  readonly feedback: ContentMutationFeedback;
  readonly onAuthenticate: () => void;
  readonly onRetry: () => void;
}) {
  if (feedback.status !== "failure") return null;
  const refreshFailure = feedback.authorityRefreshFailure;
  const recovery = feedback.retryPolicy === "same-key"
    ? zhCN.contentRecovery.pending
    : feedback.retryPolicy === "refresh"
      ? (feedback.authorityRefreshed
          ? "状态已更新，请重新操作。"
          : refreshFailure?.status === "authentication-required"
            ? "自动重读需要重新完成安全登录。"
            : "自动重读失败，请先恢复网络并重新读取作品。")
      : feedback.retryPolicy === "sign-in"
        ? "请重新完成安全登录。"
        : "请修正问题后再试。";
  const requiresAuthentication = feedback.retryPolicy === "sign-in" || refreshFailure?.status === "authentication-required";
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.banner, styles.error]}>
      <Text style={styles.title}>{feedback.message}</Text>
      <Text style={styles.body}>{recovery}</Text>
      <ProblemReference code={feedback.code} traceId={feedback.traceId} style={styles.meta} />
      {refreshFailure ? <><Text style={styles.meta}>刷新失败：{refreshFailure.message}</Text><ProblemReference code={refreshFailure.code} traceId={refreshFailure.traceId} style={styles.meta} /></> : null}
      {feedback.retryPolicy === "same-key"
        ? <Pressable accessibilityHint={zhCN.contentRecovery.retryHint} accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{zhCN.contentRecovery.retry}</Text></Pressable>
        : requiresAuthentication
          ? <Pressable accessibilityRole="button" onPress={onAuthenticate} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>安全登录</Text></Pressable>
          : null}
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.sm },
  error: { borderColor: colors.rose, backgroundColor: colors.roseSoft },
  title: { ...typography.small, color: colors.ink, fontWeight: "800" },
  body: { ...typography.utility, color: colors.secondaryInk, marginTop: spacing.xxs },
  meta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  action: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  actionText: { ...typography.label, color: colors.inverse, textAlign: "center" },
  pressed: { opacity: 0.68 },
});
