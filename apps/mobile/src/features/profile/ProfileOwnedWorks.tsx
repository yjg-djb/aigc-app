import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";

import { colors, radii, spacing, typography } from "../../shared/theme/tokens.ts";
import type { OwnedContentReadState } from "../publication/useOwnedContentPublications.ts";

const statusLabels = { draft: "草稿", pending_review: "待审核", published: "已发布", rejected: "未通过", deleted: "已撤回" } as const;

export function ProfileOwnedWorks({ state, busy, onOpenPublishing, onRetry, onSignIn }: {
  readonly state: OwnedContentReadState;
  readonly busy: boolean;
  readonly onOpenPublishing: () => void;
  readonly onRetry: () => void;
  readonly onSignIn: () => void;
}) {
  if (state.status === "loading") return <View accessibilityLiveRegion="polite" style={styles.state}><ActivityIndicator accessibilityLabel="正在读取个人作品" color={colors.info} /><Text style={styles.stateText}>正在读取服务端个人作品…</Text></View>;
  if (state.status === "authentication-required" || state.status === "offline" || state.status === "error") {
    const signIn = state.status === "authentication-required";
    return <View accessibilityLiveRegion="assertive" accessibilityRole="alert" style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>{signIn ? "登录后查看个人作品" : state.status === "offline" ? "网络不可用" : "个人作品读取失败"}</Text><Text style={styles.stateText}>{state.message}</Text><Text selectable style={styles.meta}>错误代码：{state.code}{state.traceId ? ` · Trace ID：${state.traceId}` : ""}</Text><Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={signIn ? onSignIn : onRetry} style={({ pressed }) => [styles.action, busy && styles.disabled, pressed && !busy && styles.pressed]}><Text style={styles.actionText}>{signIn ? "安全登录" : "重新读取"}</Text></Pressable></View>;
  }
  if (state.status === "empty") return <View style={styles.state}><Text accessibilityRole="header" style={styles.stateTitle}>还没有真实作品</Text><Text style={styles.stateText}>前往发布管理保存第一个仅自己可见的草稿。</Text><Pressable accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>新建真实草稿</Text></Pressable></View>;
  const visibleItems = state.items.slice(0, 6);
  return (
    <View style={styles.grid}>
      {visibleItems.map((work) => <Pressable key={work.id} accessibilityHint="打开真实发布管理" accessibilityLabel={`${work.title || "未命名草稿"}，${statusLabels[work.publicationStatus]}，版本 ${work.publicationVersion}`} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.card, pressed && styles.pressed]}><View style={styles.cardTop}><Text numberOfLines={2} style={styles.cardTitle}>{work.title || "未命名草稿"}</Text><View style={styles.status}><Text style={styles.statusText}>{work.moderationStatus === "hidden" ? "平台已隐藏" : statusLabels[work.publicationStatus]}</Text></View></View>{work.body ? <Text numberOfLines={3} style={styles.cardBody}>{work.body}</Text> : null}<Text style={styles.meta}>版本 {work.publicationVersion} · {new Date(work.updatedAt).toLocaleDateString("zh-CN")}</Text></Pressable>)}
      {state.nextCursor || state.items.length > visibleItems.length ? <Pressable accessibilityHint={state.nextCursor ? `当前已加载 ${state.items.length} 个作品，发布管理可继续读取更多` : `还有 ${state.items.length - visibleItems.length} 个作品`} accessibilityRole="button" onPress={onOpenPublishing} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{state.nextCursor ? "查看全部作品" : `查看全部 ${state.items.length} 个作品`}</Text></Pressable> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { gap: spacing.sm },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md },
  cardTop: { flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: spacing.sm },
  cardTitle: { ...typography.heading, color: colors.ink, flex: 1, minWidth: 180 },
  cardBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.sm },
  status: { minHeight: 28, borderRadius: radii.pill, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  statusText: { ...typography.utility, color: colors.secondaryInk, fontWeight: "800" },
  meta: { ...typography.utility, color: colors.muted, marginTop: spacing.xs },
  state: { minHeight: 150, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.lg, alignItems: "center", justifyContent: "center", gap: spacing.sm },
  stateTitle: { ...typography.heading, color: colors.ink, textAlign: "center" },
  stateText: { ...typography.small, color: colors.secondaryInk, textAlign: "center" },
  action: { minHeight: 48, borderRadius: radii.md, backgroundColor: colors.ink, paddingHorizontal: spacing.md, alignItems: "center", justifyContent: "center" },
  actionText: { ...typography.label, color: colors.inverse },
  disabled: { opacity: 0.38 },
  pressed: { opacity: 0.72 },
});
