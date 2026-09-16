import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import type { ContentMutationFeedback } from "./useContentMutationController.ts";

export function ContentMutationFeedbackView({ feedback, onAuthenticate, onRetry }: {
  readonly feedback: ContentMutationFeedback;
  readonly onAuthenticate: () => void;
  readonly onRetry: () => void;
}) {
  if (feedback.status === "idle" || feedback.status === "submitting") return null;
  if (feedback.status === "success") {
    return (
      <View accessibilityLiveRegion="polite" style={[styles.banner, styles.success]}>
        <Text style={styles.title}>{feedback.message}</Text>
        <></>
        {feedback.authorityReads.map((read) => (
          <></>
        ))}
      </View>
    );
  }
  const refreshFailure = feedback.authorityRefreshFailure;
  const recovery = feedback.retryPolicy === "same-key"
    ? zhCN.contentRecovery.pending
    : feedback.retryPolicy === "refresh"
      ? (feedback.authorityRefreshed
          ? "已采用最新服务端互动状态，请重新操作。"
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
      <Text selectable style={styles.meta}>错误代码：{feedback.code}{feedback.traceId ? ` · Trace ID：${feedback.traceId}` : ""}</Text>
      {feedback.authorityReads.map((read) => (
        <></>
      ))}
      {feedback.authorityRefreshReads.map((read) => (
        <></>
      ))}
      {refreshFailure ? <Text selectable style={styles.meta}>重读失败：{refreshFailure.message}{` · 错误代码：${refreshFailure.code}`}{refreshFailure.traceId ? ` · Trace ID：${refreshFailure.traceId}` : ""}</Text> : null}
      {feedback.retryPolicy === "same-key"
        ? <Pressable accessibilityHint={zhCN.contentRecovery.retryHint} accessibilityRole="button" onPress={onRetry} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{zhCN.contentRecovery.retry}</Text></Pressable>
        : requiresAuthentication
          ? <Pressable accessibilityRole="button" onPress={onAuthenticate} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>安全登录</Text></Pressable>
          : null}
    </View>
  );
}

function authorityKey(read: { readonly scope: string; readonly page?: number; readonly requestId: string }): string {
  return `${read.scope}:${read.page ?? 0}:${read.requestId}`;
}

function authorityLabel(scope: "content-detail" | "content-comments", page?: number): string {
  return scope === "content-detail" ? "作品详情" : `评论列表${page ? `第 ${page} 页` : ""}`;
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
