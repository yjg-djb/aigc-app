import { useEffect, useMemo, useRef, useState } from "react";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { FlatList, Keyboard, Pressable, RefreshControl, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import {
  commerceOrderStatusLabel,
  formatCommerceDate,
  formatCommerceMoney,
  matchesCommerceOrderFilter,
  type CommerceOrderFilter,
} from "../../shared/commerce/commercePresentation.ts";
import type { CommerceOrderBucket, CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import type { CommerceReadFailure } from "../../shared/commerce/commerceReadState.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { FigmaIcon } from "../../shared/ui/FigmaIcon.tsx";
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { CommerceReadStateView } from "../commerce/CommerceReadStateView.tsx";
import { useCommerceOrders } from "../commerce/useCommerceReads.ts";

const copy = zhCN.entries.orders;

const statusEntries: readonly {
  id: CommerceOrderFilter | "after_sales" | "pending_review";
  icon: OutlineIconName;
  label: string;
}[] = [
  { id: "all", label: "全部", icon: "layers" },
  { id: "pending_payment", label: "待支付", icon: "payment" },
  { id: "pending_shipment", label: "待发货", icon: "package" },
  { id: "pending_receipt", label: "待收货", icon: "truck" },
  { id: "pending_review", label: consumerPages.orders.pendingReview, icon: "review" },
  { id: "after_sales", label: "退款/售后", icon: "refund" },
] as const;

type OrderCenterScreenProps = {
  readonly onAfterSales: () => void;
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
};
type Filter = CommerceOrderFilter | "pending_review";

/** Search waits for a short pause in typing, then asks the server (an older server ignores it and the list filters loaded orders). */
function useSettledQuery(value: string): string {
  const [settled, setSettled] = useState("");
  useEffect(() => {
    const next = value.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
    const timer = setTimeout(() => setSettled(next), next ? 350 : 0);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}

export function OrderCenterScreen({ onAfterSales, onBack, onOpenOrder }: OrderCenterScreenProps) {
  const session = useMobileSession();
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<Filter>("all");
  const [draft, setDraft] = useState("");
  const query = useSettledQuery(draft);
  const bucket: CommerceOrderBucket = filter === "pending_review" ? "all" : filter;
  const orders = useCommerceOrders(bucket, query);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const page = orders.state.status === "content" ? orders.state.data : null;
  // Counts stay on screen while another bucket loads.
  const lastCounts = useRef<CommerceOrderBucketCounts | null>(null);
  if (page?.counts) lastCounts.current = page.counts;
  if (orders.state.status === "empty" && !query && bucket === "all") lastCounts.current = null;
  const counts = lastCounts.current;
  const items = page?.items ?? [];
  const visibleOrders = useMemo(() => items.filter((order) => {
    const haystack = `${order.number} ${order.firstItem?.productName ?? ""}`.toLocaleLowerCase("zh-CN");
    return matchesCommerceOrderFilter(order.status, bucket) && (!query || haystack.includes(query));
  }), [bucket, query, items]);

  const handleBack = () => {
    if (filter !== "all" || draft) {
      setFilter("all");
      setDraft("");
      Keyboard.dismiss();
      return;
    }
    onBack();
  };
  const sectionTitle = filter === "all" ? copy.all : statusEntries.find((entry) => entry.id === filter)?.label ?? copy.all;
  const countLabel = counts && !query ? `共 ${counts[bucket]}${copy.countSuffix}` : `${visibleOrders.length}${copy.countSuffix}`;
  const blocked = orders.state.status !== "content" && orders.state.status !== "empty";

  return (
    <View style={styles.screen}>
      <SearchHeader canReset={filter !== "all" || Boolean(draft)} query={draft} onBack={handleBack} onQueryChange={setDraft} />
      <View style={styles.statusRow}>
        {statusEntries.map((entry) => {
          const countable = entry.id !== "after_sales" && entry.id !== "pending_review";
          const count = !countable ? 0 : counts ? counts[entry.id as CommerceOrderBucket]
            : items.filter((order) => matchesCommerceOrderFilter(order.status, entry.id as CommerceOrderFilter)).length;
          const selected = entry.id !== "after_sales" && filter === entry.id;
          return (
            <Pressable
              key={entry.id}
              accessibilityLabel={countable ? `${entry.label}，${count}${copy.countSuffix}` : entry.label}
              accessibilityRole="button"
              accessibilityState={entry.id === "after_sales" ? undefined : { selected }}
              onPress={() => entry.id === "after_sales" ? onAfterSales() : setFilter(entry.id as Filter)}
              style={({ pressed }) => [styles.statusEntry, selected && styles.statusEntrySelected, pressed && styles.pressed]}
            >
              <View style={styles.iconZone}>
                <OutlineIcon name={entry.icon} />
                {entry.id === "pending_payment" && count > 0 ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.badge}><Text style={styles.badgeText}>{count > 9 ? "9+" : count}</Text></View> : null}
              </View>
              <Text numberOfLines={2} style={[styles.statusLabel, selected && styles.statusLabelSelected]}>{entry.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {filter === "pending_review" ? <CommerceReadStateView title={consumerPages.orders.reviewsUnavailable} body={consumerPages.orders.reviewsBody} />
        : blocked ? <OrderReadState state={orders.state} sessionStatus={session.status} onAuthenticate={() => void authenticate()} onRetry={orders.retry} onBack={onBack} />
        : <FlatList
          contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }, !visibleOrders.length && styles.emptyListContent]}
          data={visibleOrders}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={(order) => order.id}
          onEndReached={() => { if (page?.nextCursor && !orders.loadingMore && !orders.loadMoreFailure) orders.loadMore(); }}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={false} onRefresh={orders.retry} accessibilityLabel="刷新订单" />}
          ListHeaderComponent={<View style={styles.listHeader}><Text accessibilityRole="header" style={styles.listTitle}>{sectionTitle}</Text><Text style={styles.listCount}>{countLabel}</Text></View>}
          ListEmptyComponent={<View accessibilityRole="summary" style={styles.emptyState}><View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.emptyMark}><AppIcon color={colors.muted} name="check" size={24} /></View><Text style={styles.emptyTitle}>没有匹配订单</Text><Text style={styles.emptyBody}>{query ? "没有找到匹配的订单，请换个订单号或商品关键词。" : "当前筛选下没有订单。"}</Text></View>}
          ListFooterComponent={visibleOrders.length ? <OrderListFooter failure={orders.loadMoreFailure} hasMore={Boolean(page?.nextCursor)} loading={orders.loadingMore} onLoadMore={orders.loadMore} /> : null}
          renderItem={({ item }) => <OrderCard order={item} onOpen={() => onOpenOrder(item.id)} />}
          showsVerticalScrollIndicator={false}
        />}
    </View>
  );
}
type CommerceOrderBucketCounts = Readonly<Record<CommerceOrderBucket, number>>;

function OrderReadState({ state, sessionStatus, onAuthenticate, onRetry, onBack }: {
  readonly state: ReturnType<typeof useCommerceOrders>["state"];
  readonly sessionStatus: ReturnType<typeof useMobileSession>["status"];
  readonly onAuthenticate: () => void;
  readonly onRetry: () => void;
  readonly onBack: () => void;
}) {
  if (state.status === "loading") return <OrdersSkeleton label="正在读取订单" count={3} style={{ padding: spacing.md }} />;
  if (state.status === "content" || state.status === "empty") return null;
  const authenticationRequired = state.status === "authentication-required";
  const title = authenticationRequired ? "需要安全登录" : state.status === "offline" ? "当前网络不可用" : "订单读取失败";
  return <CommerceReadStateView
    title={title}
    body={state.message}
    failure={state}
    actionLabel={authenticationRequired ? (sessionStatus === "unverified" ? "重新验号" : "安全登录") : state.retryable ? "重新读取" : "返回我的"}
    onAction={authenticationRequired ? onAuthenticate : state.retryable ? onRetry : onBack}
  />;
}

function OrderListFooter({ failure, hasMore, loading, onLoadMore }: {
  readonly failure: CommerceReadFailure | null;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly onLoadMore: () => void;
}) {
  // More pages load on their own at the end of the list; the button only appears to retry a failed page.
  return (
    <View style={styles.listFooter}>
      {failure ? <View accessibilityRole="alert" style={styles.pageFailure}><Text style={styles.pageFailureTitle}>更多订单暂时没加载出来</Text><Text style={styles.pageFailureBody}>{failure.message}</Text></View> : null}
      {failure ? <Pressable accessibilityRole="button" accessibilityState={{ busy: loading, disabled: loading }} disabled={loading} onPress={onLoadMore} style={({ pressed }) => [styles.loadMoreButton, loading && styles.loadMoreButtonDisabled, pressed && !loading && styles.pressed]}><Text style={styles.loadMoreButtonText}>{loading ? "正在读取更多订单…" : "重试加载更多"}</Text></Pressable>
        : hasMore ? <Text accessibilityLiveRegion="polite" style={styles.pageEnd}>{loading ? "正在读取更多订单…" : ""}</Text>
          : <Text accessibilityRole="summary" style={styles.pageEnd}>没有更多订单了</Text>}
    </View>
  );
}

function SearchHeader({ canReset, query, onBack, onQueryChange }: {
  readonly canReset: boolean;
  readonly query: string;
  readonly onBack: () => void;
  readonly onQueryChange: (value: string) => void;
}) {
  return (
    // Same field, icon, clear control and button as the home search page (approved 2026-11-04).
    <View style={styles.searchHeader}>
      <Pressable accessibilityLabel={canReset ? "返回全部订单" : "返回我的"} accessibilityRole="button" hitSlop={touchTargets.compactHeaderHitSlop} onPress={onBack} style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="back" size={20} /></Pressable>
      <View style={styles.searchBox}>
        <FigmaIcon name="search" size={20} color={colors.muted} />
        <TextInput accessibilityLabel={copy.searchPlaceholder} maxLength={80} onChangeText={onQueryChange} onSubmitEditing={() => Keyboard.dismiss()} placeholder={copy.searchPlaceholder} placeholderTextColor={colors.quiet} returnKeyType="search" style={styles.searchInput} value={query} />
        {query ? <Pressable accessibilityRole="button" accessibilityLabel="清空搜索" hitSlop={touchTargets.compactIconHitSlop} onPress={() => onQueryChange("")} style={({ pressed }) => [styles.clearButton, pressed && styles.pressed]}><AppIcon color={colors.muted} name="close" size={16} /></Pressable> : null}
      </View>
      <Pressable accessibilityHint="按当前关键词筛选并关闭键盘" accessibilityRole="button" onPress={() => Keyboard.dismiss()} style={({ pressed }) => [styles.searchButton, pressed && styles.pressed]}><Text style={styles.searchButtonText}>{copy.searchAction}</Text></Pressable>
    </View>
  );
}

/** The card is the way into the order; its one action names what the order needs next. */
function orderNextStep(status: CommerceOrderSummary["status"]): { readonly label: string; readonly primary: boolean } | null {
  if (status === "pending_payment") return { label: "去支付", primary: true };
  if (status === "shipped") return { label: "确认收货", primary: false };
  return null;
}

function OrderCard({ order, onOpen }: { readonly order: CommerceOrderSummary; readonly onOpen: () => void }) {
  const itemTitle = order.firstItem?.productName ?? "订单商品信息待恢复";
  const next = orderNextStep(order.status);
  return (
    <Pressable accessibilityHint={next ? `打开订单，${next.label}` : "打开订单详情"} accessibilityLabel={`${commerceOrderStatusLabel[order.status]}，${itemTitle}，${formatCommerceMoney(order.total, order.currency)}，${copy.orderDate}${formatCommerceDate(order.createdAt)}`} accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.orderCard, pressed && styles.pressed]}>
      <View style={styles.orderMain}>
        {order.firstItem?.productImage ? <RemoteImage uri={order.firstItem.productImage} label={itemTitle} usage="thumbnail" resizeMode="cover" style={styles.orderImage} /> : <View style={styles.orderImagePlaceholder}><Text style={styles.orderImagePlaceholderText}>IDO</Text></View>}
        <View style={styles.orderCopy}><Text style={styles.orderState}>{commerceOrderStatusLabel[order.status]}</Text><Text numberOfLines={2} style={styles.orderTitle}>{itemTitle}{order.itemCount > 1 ? ` 等 ${order.itemCount} 件` : ""}</Text><Text style={styles.orderPrice}>{formatCommerceMoney(order.total, order.currency)}</Text></View>
      </View>
      <View style={styles.orderFooter}><Text style={styles.orderDate}>{copy.orderDate} {formatCommerceDate(order.createdAt)}</Text>
        {next ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.orderAction, !next.primary && styles.orderActionOutline]}><Text style={[styles.orderActionText, !next.primary && styles.orderActionOutlineText]}>{next.label}</Text></View>
          : <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.orderChevron}>›</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  searchHeader: { minHeight: 64, paddingLeft: spacing.xxs, paddingRight: spacing.sm, paddingVertical: spacing.xs, flexDirection: "row", alignItems: "center", gap: spacing.xs, backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  backButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  // The home search page's field and button (PublicSearchScreen searchBox / submitSearch).
  searchBox: { flex: 1, minWidth: 0, minHeight: 52, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.sm, flexDirection: "row", alignItems: "center", gap: spacing.xs },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 0, ...typography.body, color: colors.ink },
  clearButton: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  searchButton: { minHeight: touchTargets.minimum, minWidth: 56, backgroundColor: colors.ink, borderRadius: radii.sm, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xs },
  searchButtonText: { ...typography.label, color: colors.inverse },
  statusRow: { minHeight: 100, flexDirection: "row", alignItems: "stretch", backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  statusEntry: { flex: 1, minWidth: 0, minHeight: 88, paddingVertical: spacing.xs, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
  statusEntrySelected: { backgroundColor: colors.raisedSurface },
  iconZone: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: 2, right: 1, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: colors.surface },
  badgeText: { color: colors.inverse, fontSize: 9, lineHeight: 11, fontWeight: "900" },
  statusLabel: { ...typography.label, color: colors.secondaryInk, marginTop: 1, textAlign: "center" },
  statusLabelSelected: { color: colors.ink, fontWeight: "900" },
  listContent: { paddingTop: spacing.sm, paddingBottom: spacing.xl, gap: spacing.sm },
  emptyListContent: { flexGrow: 1 },
  listHeader: { minHeight: 30, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  listTitle: { ...typography.heading, color: colors.ink, fontWeight: "900" },
  listCount: { ...typography.small, color: colors.muted },
  orderCard: { minHeight: 158, borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  orderMain: { flexDirection: "row", alignItems: "flex-start" },
  orderImage: { width: 104, height: 104, borderRadius: radii.md, backgroundColor: colors.softFill },
  orderImagePlaceholder: { width: 104, height: 104, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  orderImagePlaceholderText: { ...typography.label, color: colors.quiet },
  orderCopy: { flex: 1, minWidth: 0, marginLeft: spacing.md, paddingRight: spacing.xxs },
  orderState: { ...typography.body, color: colors.secondaryInk, fontWeight: "800" },
  orderTitle: { ...typography.heading, color: colors.ink, fontWeight: "900", marginTop: spacing.sm },
  orderPrice: { fontSize: 18, lineHeight: 24, color: colors.ink, fontWeight: "900", marginTop: spacing.md },
  orderFooter: { minHeight: touchTargets.minimum, marginTop: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  orderDate: { ...typography.small, color: colors.muted, flexShrink: 1 },
  orderAction: { minWidth: 92, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  orderActionText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  orderActionOutline: { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine },
  orderActionOutlineText: { color: colors.ink },
  orderChevron: { ...typography.heading, color: colors.muted, paddingHorizontal: spacing.xs },
  emptyState: { flex: 1, minHeight: 240, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl },
  emptyMark: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md },
  emptyBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  listFooter: { gap: spacing.sm, marginTop: spacing.sm },
  pageFailure: { borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.md },
  pageFailureTitle: { ...typography.body, color: colors.ink, fontWeight: "900" },
  pageFailureBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  loadMoreButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  loadMoreButtonDisabled: { opacity: 0.58 },
  loadMoreButtonText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  pageEnd: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.xs },
  pressed: { opacity: 0.62 },
});
