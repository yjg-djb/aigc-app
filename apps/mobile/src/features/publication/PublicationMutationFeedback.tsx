import { Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentMutationFeedback } from "./useOwnedContentMutationController.ts";

export function PublicationMutationFeedback({ feedback, onRetry, onSignIn, onDismiss, onDone, doneLabel = "返回首页" }: {
  readonly feedback: OwnedContentMutationFeedback;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
  readonly onDismiss: () => void;
  readonly onDone?: () => void;
  readonly doneLabel?: string;
}) {
  if (feedback.status === "idle") return null;
  if (feedback.status === "submitting") {
    return <View accessibilityLiveRegion="polite" style={[styles.panel, styles.progress]}><Text style={styles.title}>正在提交…</Text></View>;
  }
  if (feedback.status === "success") {
    return (
      <View accessibilityLiveRegion="polite" style={[styles.panel, styles.success]}>
        <View style={styles.successRow}>
          <Text style={styles.successBody}>✓ {feedback.message}</Text>
          <View style={styles.successActions}>
            {onDone ? (
              <Pressable accessibilityRole="button" onPress={onDone} style={({ pressed }) => [styles.donePill, pressed && styles.pressed]}>
                <Text style={styles.donePillText}>{doneLabel}</Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" onPress={onDismiss} style={({ pressed }) => [styles.dismissLink, pressed && styles.pressed]}>
              <Text style={styles.dismissText}>知道了</Text>
            </Pressable>
          </View>
        </View>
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
      <Text accessibilityRole="header" style={styles.title}>{feedback.kind === "offline" ? "网络不可用" : feedback.kind === "conflict" ? "作品状态已变化" : signIn ? "需要重新登录" : "暂未完成提交"}</Text>
      <Text style={styles.body}>{feedback.message}{recovery ? ` ${recovery}` : ""}</Text>
      {refreshFailure ? <Text style={styles.body}>{refreshFailure.message}</Text> : null}
      {retry || signIn ? <Pressable accessibilityHint={retry ? "重试确认上次操作" : "打开登录页重新登录"} accessibilityRole="button" onPress={retry ? onRetry : onSignIn} style={({ pressed }) => [styles.primaryAction, pressed && styles.pressed]}><Text style={styles.primaryActionText}>{retry ? "重试" : "登录"}</Text></Pressable> : null}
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
  successRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: spacing.xs },
  successBody: { ...typography.small, color: colors.ink, fontWeight: "600", flex: 1, minWidth: 160 },
  successActions: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  donePill: { minHeight: 34, paddingHorizontal: spacing.sm + 4, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  donePillText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  dismissLink: { minHeight: 34, paddingHorizontal: spacing.xs, alignItems: "center", justifyContent: "center" },
  dismissText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  pressed: { opacity: 0.72 },
});
