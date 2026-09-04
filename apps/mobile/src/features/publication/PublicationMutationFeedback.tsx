import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentMutationFeedback } from "./useOwnedContentMutationController.ts";

export function PublicationMutationFeedback({ feedback, onRetry, onSignIn, onDismiss }: {
  readonly feedback: OwnedContentMutationFeedback;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
  readonly onDismiss: () => void;
}) {
  if (feedback.status === "idle") return null;
  if (feedback.status === "submitting") {
    return <View accessibilityLiveRegion="polite" style={[styles.panel, styles.progress]}><Text style={styles.title}>正在等待服务端确认</Text><Text style={styles.body}>写入完成后还会重新读取权威作品状态，请勿重复提交。</Text></View>;
  }
  if (feedback.status === "success") {
    return (
      <View accessibilityLiveRegion="polite" style={[styles.panel, styles.success]}>
        <Text accessibilityRole="header" style={styles.title}>服务端已确认</Text>
        <Text style={styles.body}>{feedback.message}</Text>
        <Text selectable style={styles.meta}>写入回执 Request ID：{feedback.requestId}{feedback.traceId ? ` · Trace ID：${feedback.traceId}` : ""}{feedback.replayed ? " · 同键重放" : " · 首次处理"}</Text>
        <Text selectable style={styles.meta}>权威重读 Request ID：{feedback.authorityRequestId}{feedback.authorityTraceId?` · Trace ID：${feedback.authorityTraceId}`:""}</Text>
        <Pressable accessibilityRole="button" onPress={onDismiss} style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}><Text style={styles.secondaryActionText}>知道了</Text></Pressable>
      </View>
    );
  }
  const refreshFailure = feedback.authorityRefreshFailure;
  const signIn = feedback.retryPolicy === "sign-in" || refreshFailure?.status === "authentication-required";
  const retry = feedback.retryPolicy === "same-key";
  const recovery = feedback.authorityRefreshed
    ? "已重新读取并采用最新作品状态。"
    : feedback.collectionRefreshRequested
      ? "已请求重新读取个人作品列表。"
      : refreshFailure
        ? "自动重读失败，请按错误信息恢复后重新读取。"
        : "";
  return (
    <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={[styles.panel, styles.failure]}>
      <Text accessibilityRole="header" style={styles.title}>{feedback.kind === "offline" ? "网络不可用" : feedback.kind === "conflict" ? "作品状态已变化" : signIn ? "需要重新登录" : "内容写入未确认"}</Text>
      <Text style={styles.body}>{feedback.message}{recovery ? ` ${recovery}` : ""}</Text>
      <Text selectable style={styles.meta}>错误代码：{feedback.code}{feedback.traceId ? ` · Trace ID：${feedback.traceId}` : ""}</Text>
      {refreshFailure ? <Text selectable style={styles.meta}>重读失败：{refreshFailure.message}{` · 错误代码：${refreshFailure.code}`}{refreshFailure.traceId ? ` · Trace ID：${refreshFailure.traceId}` : ""}</Text> : null}
      {retry || signIn ? <Pressable accessibilityHint={retry ? "保留原幂等键重新确认同一次写入" : "使用系统浏览器完成安全登录"} accessibilityRole="button" onPress={retry ? onRetry : onSignIn} style={({ pressed }) => [styles.primaryAction, pressed && styles.pressed]}><Text style={styles.primaryActionText}>{retry ? "使用同一请求重试" : "安全登录"}</Text></Pressable> : null}
      {!retry && !signIn ? <Pressable accessibilityRole="button" onPress={onDismiss} style={({ pressed }) => [styles.secondaryAction, pressed && styles.pressed]}><Text style={styles.secondaryActionText}>关闭提示</Text></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, padding: spacing.md, gap: spacing.xs },
  progress: { backgroundColor: colors.infoSoft, borderColor: colors.strongLine },
  success: { backgroundColor: colors.successSoft, borderColor: colors.teal },
  failure: { backgroundColor: colors.roseSoft, borderColor: colors.rose },
  title: { ...typography.heading, color: colors.ink },
  body: { ...typography.small, color: colors.secondaryInk },
  meta: { ...typography.utility, color: colors.muted },
  primaryAction: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  primaryActionText: { ...typography.label, color: colors.inverse },
  secondaryAction: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  secondaryActionText: { ...typography.label, color: colors.secondaryInk },
  pressed: { opacity: 0.72 },
});
