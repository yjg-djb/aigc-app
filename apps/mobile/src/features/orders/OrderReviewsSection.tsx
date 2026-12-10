import { useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { formatCommerceDate, formatCommerceMoney } from "../../shared/commerce/commercePresentation.ts";
import {
  createOrderReviewsRepository,
  type OrderReviewCounts,
  type OrderReviewsTab,
  type PendingOrderReviewItem,
  type SubmittedOrderReviewItem,
} from "../../shared/commerce/orderReviewsRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { OrderReviewSheet } from "./OrderReviewSheet.tsx";

type State = {
  binding: string | null;
  tab: OrderReviewsTab;
  pending: PendingOrderReviewItem[];
  submitted: SubmittedOrderReviewItem[];
  counts: OrderReviewCounts;
  cursor: string | null;
  busy: boolean;
  error: boolean;
};

export function OrderReviewsSection({ onOpenOrder, onAuthenticate, horizontalPadding, query = "" }: {
  readonly onOpenOrder: (orderId: string) => void;
  readonly onAuthenticate: () => void;
  readonly horizontalPadding: number;
  readonly query?: string;
}) {
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const { active, revision, client, isActive } = useScreenRequestGate(Boolean(binding));
  const [tab, setTab] = useState<OrderReviewsTab>("pending");
  const [retry, setRetry] = useState(0);
  const [reviewTarget, setReviewTarget] = useState<PendingOrderReviewItem | null>(null);
  const [state, setState] = useState<State>({
    binding,
    tab: "pending",
    pending: [],
    submitted: [],
    counts: { pending: 0, submitted: 0 },
    cursor: null,
    busy: true,
    error: false,
  });
  const loadNext = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    if (!binding || !active) return;
    let live = true;
    let busy = false;
    let pending: PendingOrderReviewItem[] = [];
    let submitted: SubmittedOrderReviewItem[] = [];
    let counts: OrderReviewCounts = { pending: 0, submitted: 0 };
    let cursor: string | null = null;
    const fence = () => { if (!live || !isActive()) throw Error("ORDER_REVIEWS_INACTIVE"); };
    const repo = createOrderReviewsRepository(client, {
      publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
    });

    async function load() {
      if (busy) return;
      busy = true;
      setState(prev => ({ ...prev, binding, tab, pending, submitted, cursor, busy: true, error: false }));
      try {
        if (tab === "pending") {
          const page = await repo.listPending({ cursor, limit: 20 });
          fence();
          if (page.nextCursor && page.nextCursor === cursor) throw Error("ORDER_REVIEWS_CURSOR_STALLED");
          const known = new Set(pending.map(item => item.orderItemId));
          pending = [...pending, ...page.items.filter(item => !known.has(item.orderItemId))];
          counts = page.counts;
          cursor = page.nextCursor;
        } else {
          const page = await repo.listSubmitted({ cursor, limit: 20 });
          fence();
          if (page.nextCursor && page.nextCursor === cursor) throw Error("ORDER_REVIEWS_CURSOR_STALLED");
          const known = new Set(submitted.map(item => item.id));
          submitted = [...submitted, ...page.items.filter(item => !known.has(item.id))];
          counts = page.counts;
          cursor = page.nextCursor;
        }
        setState({ binding, tab, pending, submitted, counts, cursor, busy: false, error: false });
      } catch {
        if (live && isActive()) {
          setState(prev => ({ ...prev, binding, tab, pending, submitted, counts, cursor, busy: false, error: true }));
        }
      } finally {
        busy = false;
      }
    }

    loadNext.current = () => { void load(); };
    void load();
    return () => { live = false; loadNext.current = null; };
  }, [binding, active, revision, retry, tab, client, isActive]);

  if (!binding) {
    return (
      <View style={styles.centerState}>
        <Text style={styles.emptyTitle}>登录后查看待评价订单</Text>
        <Pressable accessibilityRole="button" onPress={onAuthenticate} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Text style={styles.primaryButtonText}>安全登录</Text>
        </Pressable>
      </View>
    );
  }

  const current = state.binding === binding && state.tab === tab
    ? state
    : { ...state, pending: [], submitted: [], cursor: null, busy: true, error: false };
  const needle = query.trim().toLocaleLowerCase("zh-CN");
  const visiblePending = needle
    ? current.pending.filter(item => `${item.orderNo} ${item.productName} ${item.variantName ?? ""}`.toLocaleLowerCase("zh-CN").includes(needle))
    : current.pending;
  const visibleSubmitted = needle
    ? current.submitted.filter(item => `${item.orderNo} ${item.productName} ${item.body} ${item.merchantReply ?? ""}`.toLocaleLowerCase("zh-CN").includes(needle))
    : current.submitted;
  const itemsLength = tab === "pending" ? visiblePending.length : visibleSubmitted.length;

  return (
    <>
      <ScrollView
        contentContainerStyle={[styles.list, { paddingHorizontal: horizontalPadding }]}
        refreshControl={<RefreshControl refreshing={false} onRefresh={() => setRetry(value => value + 1)} accessibilityLabel="刷新评价列表" />}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.headerRow}>
          <Text accessibilityRole="header" style={styles.title}>{tab === "pending" ? "待评价订单" : "我的评价"}</Text>
          <View accessibilityRole="tablist" style={styles.subSwitch}>
            {([
              { id: "pending", label: current.counts.pending > 0 ? `待评价 (${current.counts.pending})` : "待评价" },
              { id: "submitted", label: current.counts.submitted > 0 ? `已评价 (${current.counts.submitted})` : "已评价" },
            ] as const).map(option => (
              <Pressable
                key={option.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: tab === option.id }}
                hitSlop={touchTargets.compactHeaderHitSlop}
                onPress={() => setTab(option.id)}
                style={[styles.subSwitchItem, tab === option.id && styles.subSwitchItemActive]}
              >
                <Text style={[styles.subSwitchText, tab === option.id && styles.subSwitchTextActive]}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {tab === "pending"
          ? visiblePending.map(item => (
            <View key={item.orderItemId} style={styles.card}>
              <View style={styles.cardTop}>
                <Text style={styles.caption}>完成于 {formatCommerceDate(item.completedAt)}</Text>
                <Text style={styles.statusDone}>已完成</Text>
              </View>
              <Pressable accessibilityRole="button" onPress={() => onOpenOrder(item.orderId)} style={({ pressed }) => [styles.cardMid, pressed && styles.pressed]}>
                {item.productImage
                  ? <RemoteImage uri={item.productImage} label={item.productName} usage="thumbnail" resizeMode="cover" style={styles.thumb} />
                  : <View style={styles.thumb} />}
                <View style={styles.cardCopy}>
                  <Text numberOfLines={2} style={styles.itemTitle}>{item.productName}</Text>
                  <Text numberOfLines={1} style={styles.caption}>{item.variantName ? `${item.variantName} · ` : ""}共 {item.quantity} 件</Text>
                </View>
                <Text style={styles.price}>{formatCommerceMoney(item.lineTotal, item.currency)}</Text>
              </Pressable>
              <View style={styles.cardFoot}>
                <Text style={styles.caption}>单号 {item.orderNo.slice(-8)}</Text>
                <Pressable accessibilityRole="button" accessibilityLabel={`评价${item.productName}`} onPress={() => setReviewTarget(item)} style={({ pressed }) => [styles.reviewButton, pressed && styles.pressed]}>
                  <Text style={styles.reviewButtonText}>去评价</Text>
                </Pressable>
              </View>
            </View>
          ))
          : visibleSubmitted.map(item => (
            <Pressable key={item.id} accessibilityRole="button" onPress={() => onOpenOrder(item.orderId)} style={({ pressed }) => [styles.card, pressed && styles.pressed]}>
              <View style={styles.cardTop}>
                <Text style={styles.caption}>评价于 {formatCommerceDate(item.publishedAt)}</Text>
                <View style={styles.topRight}>
                  {item.status === "pending_review" ? <Text style={styles.statusPending}>审核中</Text>
                    : item.status === "rejected" ? <Text style={styles.statusRejected}>未通过审核</Text>
                    : item.status === "hidden" ? <Text style={styles.statusRejected}>已隐藏</Text> : null}
                  <Text style={styles.stars}>{"★".repeat(Math.max(1, Math.min(5, item.rating)))}{"☆".repeat(Math.max(0, 5 - item.rating))}</Text>
                </View>
              </View>
              <View style={styles.cardMid}>
                {item.productImage
                  ? <RemoteImage uri={item.productImage} label={item.productName} usage="thumbnail" resizeMode="cover" style={styles.thumbSm} />
                  : <View style={styles.thumbSm} />}
                <View style={styles.cardCopy}>
                  <Text numberOfLines={1} style={styles.itemTitle}>{item.productName}</Text>
                  <Text style={styles.reviewBody}>{item.body || "已打星评价"}</Text>
                  {item.merchantReply ? (
                    <View style={styles.merchantReplyBox}>
                      <Text style={styles.merchantReplyLabel}>商家回复</Text>
                      <Text style={styles.merchantReplyBody}>{item.merchantReply}</Text>
                    </View>
                  ) : null}
                  {item.status === "pending_review" ? <Text style={styles.caption}>该评价正在平台审核，通过后将在商品详情公开展示。</Text>
                    : item.status === "rejected" && item.moderationNote ? <Text style={styles.statusRejectedNote}>原因：{item.moderationNote}</Text> : null}
                </View>
              </View>
            </Pressable>
          ))}

        {current.busy
          ? (itemsLength ? <View style={styles.centerAction}><ActivityIndicator accessibilityLabel="正在读取评价" /></View> : <OrdersSkeleton label="正在读取评价" count={2} />)
          : current.error
            ? (
              <Pressable accessibilityRole="button" onPress={() => setRetry(value => value + 1)} style={styles.centerAction}>
                <Text style={styles.mutedText}>评价列表暂时无法读取，点击重试</Text>
              </Pressable>
            )
            : !itemsLength
              ? (
                <View style={styles.centerState}>
                  <Text style={styles.emptyTitle}>{tab === "pending" ? "暂无待评价订单" : "还没有发布过评价"}</Text>
                  <Text style={styles.caption}>{tab === "pending" ? "订单完成后可在这里发表评价。" : "完成订单评价后会展示在这里。"}</Text>
                </View>
              )
              : null}

        {current.cursor && !current.error ? (
          <Pressable accessibilityRole="button" disabled={current.busy} onPress={() => loadNext.current?.()} style={styles.centerAction}>
            <Text style={styles.mutedText}>加载更多</Text>
          </Pressable>
        ) : null}
      </ScrollView>

      <OrderReviewSheet
        target={reviewTarget}
        onClose={() => setReviewTarget(null)}
        onSubmitted={() => {
          setReviewTarget(null);
          setRetry(value => value + 1);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  list: { paddingTop: spacing.sm, paddingBottom: spacing.xl, gap: spacing.sm },
  headerRow: { minHeight: 36, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  title: { ...typography.heading, color: colors.ink, fontWeight: "900" },
  subSwitch: { flexDirection: "row", alignItems: "center", backgroundColor: colors.subduedFill, borderRadius: radii.xs, padding: 2, gap: 2 },
  subSwitchItem: { minHeight: 28, paddingHorizontal: 10, borderRadius: 6, alignItems: "center", justifyContent: "center" },
  subSwitchItemActive: { backgroundColor: colors.surface, shadowColor: colors.ink, shadowOffset: { width: 0, height: 1 }, shadowOpacity: 0.08, shadowRadius: 2, elevation: 1 },
  subSwitchText: { ...typography.caption, color: colors.secondaryInk, fontWeight: "600" },
  subSwitchTextActive: { color: colors.ink, fontWeight: "700" },

  card: { borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  cardTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingBottom: spacing.xs, marginBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  topRight: { flexDirection: "row", alignItems: "center", gap: spacing.xs },
  statusDone: { ...typography.small, color: colors.ink, fontWeight: "700" },
  statusPending: { ...typography.caption, color: "#B45309", backgroundColor: "#FEF3C7", paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, fontWeight: "700", overflow: "hidden" },
  statusRejected: { ...typography.caption, color: colors.rose, backgroundColor: colors.roseSoft, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, fontWeight: "700", overflow: "hidden" },
  statusRejectedNote: { ...typography.caption, color: colors.rose },
  merchantReplyBox: { marginTop: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderRadius: radii.xs, backgroundColor: colors.raisedSurface },
  merchantReplyLabel: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  merchantReplyBody: { ...typography.caption, color: colors.secondaryInk, marginTop: 2 },
  stars: { ...typography.small, color: colors.ink, letterSpacing: 1 },
  cardMid: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, paddingBottom: spacing.xs },
  thumb: { width: 68, height: 68, borderRadius: radii.xs, backgroundColor: colors.softFill },
  thumbSm: { width: 52, height: 52, borderRadius: radii.xs, backgroundColor: colors.softFill },
  cardCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  itemTitle: { ...typography.body, color: colors.ink, fontWeight: "700" },
  reviewBody: { ...typography.small, color: colors.secondaryInk },
  price: { fontSize: 15, lineHeight: 20, color: colors.ink, fontWeight: "800" },
  cardFoot: { minHeight: touchTargets.minimum, marginTop: spacing.xs, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  reviewButton: { minWidth: 76, minHeight: 32, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  reviewButtonText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },

  centerState: { minHeight: 220, alignItems: "center", justifyContent: "center", gap: spacing.sm, padding: spacing.lg },
  emptyTitle: { ...typography.heading, color: colors.ink },
  centerAction: { minHeight: touchTargets.minimum, alignItems: "center", justifyContent: "center", padding: spacing.md },
  caption: { ...typography.caption, color: colors.muted },
  mutedText: { ...typography.small, color: colors.secondaryInk },
  primaryButton: { minHeight: touchTargets.minimum, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: spacing.lg, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.label, color: colors.inverse },
  pressed: { opacity: 0.65 },
});
