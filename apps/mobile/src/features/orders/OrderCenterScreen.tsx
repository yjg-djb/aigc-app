import { useEffect, useMemo, useState } from "react";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { FlatList, Keyboard, Pressable, RefreshControl, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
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
import { OutlineIcon, type OutlineIconName } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { CommerceReadStateView } from "../commerce/CommerceReadStateView.tsx";
import { useCommerceOrders } from "../commerce/useCommerceReads.ts";
import { OrderAfterSalesSection } from "./OrderAfterSalesSection.tsx";
import { OrderReviewsSection } from "./OrderReviewsSection.tsx";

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
  readonly onAfterSales: (orderId?: string, requestId?: string) => void;
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
};
type Filter = CommerceOrderFilter | "pending_review" | "after_sales";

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
  const bucket: CommerceOrderBucket = filter === "pending_review" || filter === "after_sales" ? "all" : filter;
  const orders = useCommerceOrders(bucket, query);
  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const page = orders.state.status === "content" ? orders.state.data : null;
  // Counts stay on screen while another bucket loads.
  const [cachedCounts, setCachedCounts] = useState<CommerceOrderBucketCounts | null>(null);
  if (page?.counts && page.counts !== cachedCounts) setCachedCounts(page.counts);
  const counts = orders.state.status === "empty" && !query && bucket === "all" ? null : page?.counts ?? cachedCounts;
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
          const selected = filter === entry.id;
          return (
            <Pressable
              key={entry.id}
              accessibilityLabel={countable ? `${entry.label}，${count}${copy.countSuffix}` : entry.label}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              onPress={() => setFilter(entry.id as Filter)}
              style={({ pressed }) => [styles.statusEntry, pressed && styles.pressed]}
            >
              <View style={styles.iconZone}>
                <OutlineIcon name={entry.icon} size={22} color={selected ? colors.ink : colors.muted} />
                {entry.id === "pending_payment" && count > 0 ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.badge}><Text style={styles.badgeText}>{count > 9 ? "9+" : count}</Text></View> : null}
              </View>
              <Text numberOfLines={2} style={[styles.statusLabel, selected && styles.statusLabelSelected]}>{entry.label}</Text>
              {selected ? <View style={styles.statusIndicator} /> : null}
            </Pressable>
          );
        })}
      </View>
      {filter === "pending_review" ? <OrderReviewsSection horizontalPadding={horizontalPadding} query={query} onAuthenticate={() => void authenticate()} onOpenOrder={onOpenOrder} />
        : filter === "after_sales" ? <OrderAfterSalesSection horizontalPadding={horizontalPadding} orders={orders} query={query} onAuthenticate={() => void authenticate()} onOpenApply={orderId => onAfterSales(orderId)} onOpenRecord={(orderId, requestId) => onAfterSales(orderId, requestId)} />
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
      <Pressable accessibilityLabel={canReset ? "返回全部订单" : "返回我的"} accessibilityRole="button" hitSlop={touchTargets.compactHeaderHitSlop} onPress={onBack} style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="back" size={24} /></Pressable>
      <View style={styles.searchBox}>
        <OutlineIcon name="search" size={18} color={colors.muted} />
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

function orderStatusColor(status: CommerceOrderSummary["status"]): string {
  if (status === "pending_payment") return colors.rose;
  if (status === "paid" || status === "processing") return colors.teal;
  if (status === "shipped") return colors.info;
  if (status === "completed") return colors.ink;
  return colors.muted;
}

function orderPriceCaption(status: CommerceOrderSummary["status"]): string {
  if (status === "pending_payment") return "待付";
  if (status === "cancelled") return "未支付";
  if (status === "refunded") return "已退";
  return "实付";
}

function OrderCard({ order, onOpen }: { readonly order: CommerceOrderSummary; readonly onOpen: () => void }) {
  const itemTitle = order.firstItem?.productName ?? "订单商品信息待恢复";
  const next = orderNextStep(order.status);
  const shortNumber = order.number ? order.number.slice(-8) : "";
  return (
    <Pressable accessibilityHint={next ? `打开订单，${next.label}` : "打开订单详情"} accessibilityLabel={`${commerceOrderStatusLabel[order.status]}，${itemTitle}，${formatCommerceMoney(order.total, order.currency)}，${copy.orderDate}${formatCommerceDate(order.createdAt)}`} accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.orderCard, pressed && styles.pressed]}>
      <View style={styles.orderHeader}>
        <Text numberOfLines={1} style={styles.orderDate}>{formatCommerceDate(order.createdAt)}</Text>
        <Text style={[styles.orderState, { color: orderStatusColor(order.status) }]}>{commerceOrderStatusLabel[order.status]}</Text>
      </View>
      <View style={styles.orderMain}>
        {order.firstItem?.productImage ? <RemoteImage uri={order.firstItem.productImage} label={itemTitle} usage="thumbnail" resizeMode="cover" style={styles.orderImage} /> : <View style={styles.orderImagePlaceholder}><OutlineIcon name="package" size={22} color={colors.muted} /></View>}
        <View style={styles.orderCopy}>
          <Text numberOfLines={2} style={styles.orderTitle}>{itemTitle}</Text>
          <Text style={styles.orderQty}>{order.itemCount > 1 ? `共 ${order.itemCount} 件商品` : "共 1 件"}</Text>
        </View>
        <View style={styles.orderPriceColumn}>
          <Text style={styles.orderPrice}>{formatCommerceMoney(order.total, order.currency)}</Text>
          <Text style={styles.orderPriceCaption}>{orderPriceCaption(order.status)}</Text>
        </View>
      </View>
      <View style={styles.orderFooter}>
        <Text numberOfLines={1} style={styles.orderNumber}>{shortNumber ? `单号 ${shortNumber}` : ""}</Text>
        {next ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[styles.orderAction, !next.primary && styles.orderActionOutline]}><Text style={[styles.orderActionText, !next.primary && styles.orderActionOutlineText]}>{next.label}</Text></View>
          : <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.orderChevron}>查看详情 ›</Text>}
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
  statusRow: { minHeight: 68, paddingHorizontal: spacing.xxs, flexDirection: "row", alignItems: "stretch", backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  statusEntry: { flex: 1, minWidth: 0, minHeight: 68, paddingVertical: spacing.xs, alignItems: "center", justifyContent: "center", position: "relative" },
  iconZone: { width: 32, height: 28, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: -3, right: -4, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: colors.rose, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: colors.surface },
  badgeText: { color: colors.inverse, fontSize: 9, lineHeight: 11, fontWeight: "900" },
  statusLabel: { ...typography.caption, color: colors.muted, fontWeight: "500", marginTop: 3, textAlign: "center" },
  statusLabelSelected: { color: colors.ink, fontWeight: "800" },
  statusIndicator: { position: "absolute", bottom: 0, width: 20, height: 2.5, borderRadius: 2, backgroundColor: colors.ink },
  listContent: { paddingTop: spacing.sm, paddingBottom: spacing.xl, gap: spacing.sm },
  emptyListContent: { flexGrow: 1 },
  listHeader: { minHeight: 30, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  listTitle: { ...typography.heading, color: colors.ink, fontWeight: "900" },
  listCount: { ...typography.small, color: colors.muted },
  orderCard: { borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xxs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  orderHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingBottom: spacing.xs, marginBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  orderMain: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  orderImage: { width: 72, height: 72, borderRadius: radii.sm, backgroundColor: colors.softFill },
  orderImagePlaceholder: { width: 72, height: 72, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  orderImagePlaceholderText: { ...typography.label, color: colors.quiet },
  orderCopy: { flex: 1, minWidth: 0, paddingTop: 2 },
  orderState: { ...typography.small, fontWeight: "700", flexShrink: 0 },
  orderTitle: { ...typography.body, color: colors.ink, fontWeight: "700" },
  orderQty: { ...typography.caption, color: colors.muted, marginTop: spacing.xxs },
  orderPriceColumn: { alignItems: "flex-end", flexShrink: 0, paddingTop: 1 },
  orderPrice: { fontSize: 16, lineHeight: 22, color: colors.ink, fontWeight: "800" },
  orderPriceCaption: { ...typography.caption, color: colors.muted, marginTop: 2 },
  orderFooter: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  orderDate: { ...typography.caption, color: colors.muted, flexShrink: 1 },
  orderNumber: { ...typography.caption, color: colors.muted, flexShrink: 1 },
  orderAction: { minWidth: 76, minHeight: 32, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  orderActionText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  orderActionOutline: { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine },
  orderActionOutlineText: { color: colors.ink },
  orderChevron: { ...typography.small, color: colors.muted, fontWeight: "600" },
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
