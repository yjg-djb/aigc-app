import { useMemo, useState } from "react";
import { FlatList, Image, Keyboard, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import {
  commerceOrderStatusLabel,
  formatCommerceDate,
  formatCommerceMoney,
  matchesCommerceOrderFilter,
  type CommerceOrderFilter,
} from "../../shared/commerce/commercePresentation.ts";
import type { CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import type { CommerceReadFailure } from "../../shared/commerce/commerceReadState.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { CommerceReadStateView } from "../commerce/CommerceReadStateView.tsx";
import { useCommerceOrders } from "../commerce/useCommerceReads.ts";

const copy = zhCN.entries.orders;

const statusEntries: readonly {
  id: Exclude<CommerceOrderFilter, "all"> | "after_sales" | "pending_review";
  icon: number;
  label: string;
}[] = [
  { id: "pending_payment", label: "待支付", icon: require("../../../assets/order-payment.png") },
  { id: "pending_shipment", label: "待发货", icon: require("../../../assets/order-shipment.png") },
  { id: "pending_receipt", label: "待收货", icon: require("../../../assets/order-receipt.png") },
  { id: "pending_review", label: consumerPages.orders.pendingReview, icon: require("../../../assets/order-review.png") },
  { id: "after_sales", label: "退款/售后", icon: require("../../../assets/order-after-sales.png") },
] as const;

type OrderCenterScreenProps = {
  readonly onAfterSales: () => void;
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
};

export function OrderCenterScreen({ onAfterSales, onBack, onOpenOrder }: OrderCenterScreenProps) {
  const session = useMobileSession();
  const orders = useCommerceOrders();
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;

  if (orders.state.status === "empty") return <OrderCenterContent orders={[]} hasMore={false} loadingMore={false} loadMoreFailure={null} onAfterSales={onAfterSales} onBack={onBack} onLoadMore={orders.loadMore} onOpenOrder={onOpenOrder} onRefresh={orders.retry} />;

  if (orders.state.status !== "content") {
    const body = orders.state.status === "loading"
      ? "请稍候。"
      : orders.state.status === "offline"
          ? `${orders.state.message}`
          : orders.state.message;
    const title = orders.state.status === "loading"
      ? "正在读取订单"
      : orders.state.status === "authentication-required"
          ? "需要安全登录"
          : orders.state.status === "offline"
            ? "当前网络不可用"
            : "订单读取失败";
    const authenticationRequired = orders.state.status === "authentication-required";
    const retryableFailure = orders.state.status !== "loading" && orders.state.retryable;
    return (
      <View style={styles.screen}>
        <SearchHeader canReset={false} query="" readOnly onBack={onBack} onQueryChange={() => undefined} />
        <CommerceReadStateView
          busy={orders.state.status === "loading"}
          title={title}
          body={body}
          failure={orders.state.status === "loading" ? undefined : orders.state}
          actionLabel={authenticationRequired ? (session.status === "unverified" ? "重新验号" : "安全登录") : orders.state.status === "loading" ? undefined : retryableFailure ? "重新读取" : "返回我的"}
          onAction={orders.state.status === "loading" ? undefined : authenticationRequired ? () => void authenticate() : retryableFailure ? orders.retry : onBack}
        />
      </View>
    );
  }

  return <OrderCenterContent
    hasMore={Boolean(orders.state.data.nextCursor)}
    loadMoreFailure={orders.loadMoreFailure}
    loadingMore={orders.loadingMore}
    orders={orders.state.data.items}
    onAfterSales={onAfterSales}
    onBack={onBack}
    onLoadMore={orders.loadMore}
    onOpenOrder={onOpenOrder}
    onRefresh={orders.retry}
  />;
}

function OrderCenterContent({ orders, hasMore, loadingMore, loadMoreFailure, onAfterSales, onBack, onLoadMore, onOpenOrder, onRefresh }: {
  readonly orders: readonly CommerceOrderSummary[];
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  readonly loadMoreFailure: CommerceReadFailure | null;
  readonly onAfterSales: () => void;
  readonly onBack: () => void;
  readonly onLoadMore: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onRefresh: () => void;
}) {
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<CommerceOrderFilter | "pending_review">("all");
  const [query, setQuery] = useState("");
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const normalizedQuery = query.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  const visibleOrders = useMemo(() => orders.filter((order) => {
    const haystack = `${order.number} ${order.firstItem?.productName ?? ""}`.toLocaleLowerCase("zh-CN");
    return filter !== "pending_review" && matchesCommerceOrderFilter(order.status, filter) && (!normalizedQuery || haystack.includes(normalizedQuery));
  }), [filter, normalizedQuery, orders]);

  const handleBack = () => {
    if (filter !== "all" || query) {
      setFilter("all");
      setQuery("");
      Keyboard.dismiss();
      return;
    }
    onBack();
  };
  const sectionTitle = filter === "all" ? copy.all : statusEntries.find((entry) => entry.id === filter)?.label ?? copy.all;

  return (
    <View style={styles.screen}>
      <SearchHeader canReset={filter !== "all" || Boolean(query)} query={query} onBack={handleBack} onQueryChange={setQuery} />
      <View style={styles.statusRow}>
        {statusEntries.map((entry) => {
          let count = 0;
          if (entry.id !== "after_sales" && entry.id !== "pending_review") {
            const filterId = entry.id;
            count = orders.filter((order) => matchesCommerceOrderFilter(order.status, filterId)).length;
          }
          const selected = entry.id !== "after_sales" && filter === entry.id;
          return (
            <Pressable
              key={entry.id}
              accessibilityLabel={entry.id === "after_sales" || entry.id === "pending_review" ? entry.label : `${entry.label}，当前已加载 ${count}${copy.countSuffix}`}
              accessibilityRole="button"
              accessibilityState={entry.id === "after_sales" ? undefined : { selected }}
              onPress={() => entry.id === "after_sales" ? onAfterSales() : setFilter(entry.id)}
              style={({ pressed }) => [styles.statusEntry, selected && styles.statusEntrySelected, pressed && styles.pressed]}
            >
              <View style={styles.iconZone}>
                <Image accessible={false} source={entry.icon} style={styles.statusIcon} />
                {entry.id === "pending_payment" && count > 0 ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.badge}><Text style={styles.badgeText}>{count > 9 ? "9+" : count}</Text></View> : null}
              </View>
              <Text numberOfLines={2} style={[styles.statusLabel, selected && styles.statusLabelSelected]}>{entry.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {filter === "pending_review" ? <CommerceReadStateView title={consumerPages.orders.reviewsUnavailable} body={consumerPages.orders.reviewsBody} /> : <FlatList
        contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }, !visibleOrders.length && styles.emptyListContent]}
        data={visibleOrders}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(order) => order.id}
        ListHeaderComponent={<View style={styles.listHeader}><Text accessibilityRole="header" style={styles.listTitle}>{sectionTitle}</Text><Text style={styles.listCount}>已加载 {visibleOrders.length}{copy.countSuffix}</Text></View>}
        ListEmptyComponent={<View accessibilityRole="summary" style={styles.emptyState}><View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.emptyMark}><AppIcon color={colors.muted} name="check" size={24} /></View><Text style={styles.emptyTitle}>没有匹配订单</Text><Text style={styles.emptyBody}>{normalizedQuery ? "当前已加载订单中没有匹配项，请更换订单号或商品关键词。" : "当前筛选下没有订单。"}</Text></View>}
        ListFooterComponent={<OrderListFooter failure={loadMoreFailure} hasMore={hasMore} loading={loadingMore} onLoadMore={onLoadMore} onRefresh={onRefresh} />}
        renderItem={({ item }) => <OrderCard order={item} onOpen={() => onOpenOrder(item.id)} />}
        showsVerticalScrollIndicator={false}
      />}
    </View>
  );
}

function OrderListFooter({ failure, hasMore, loading, onLoadMore, onRefresh }: {
  readonly failure: CommerceReadFailure | null;
  readonly hasMore: boolean;
  readonly loading: boolean;
  readonly onLoadMore: () => void;
  readonly onRefresh: () => void;
}) {
  return (
    <View style={styles.listFooter}>
      {failure ? <View accessibilityRole="alert" style={styles.pageFailure}><Text style={styles.pageFailureTitle}>更多订单读取失败</Text><Text style={styles.pageFailureBody}>{failure.message}</Text>{failure.traceId ? <Text selectable style={styles.pageFailureTrace}>请求 ID：{failure.traceId}</Text> : null}</View> : null}
      {hasMore ? <Pressable accessibilityRole="button" accessibilityState={{ busy: loading, disabled: loading }} disabled={loading} onPress={onLoadMore} style={({ pressed }) => [styles.loadMoreButton, loading && styles.loadMoreButtonDisabled, pressed && !loading && styles.pressed]}><Text style={styles.loadMoreButtonText}>{loading ? "正在读取更多订单…" : failure ? "重试加载更多" : "加载更多"}</Text></Pressable> : <Text accessibilityRole="summary" style={styles.pageEnd}>没有更多订单了</Text>}
      <Pressable accessibilityRole="button" onPress={onRefresh} style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}><Text style={styles.refreshButtonText}>刷新订单</Text></Pressable>
    </View>
  );
}

function SearchHeader({ canReset, query, readOnly = false, onBack, onQueryChange }: {
  readonly canReset: boolean;
  readonly query: string;
  readonly readOnly?: boolean;
  readonly onBack: () => void;
  readonly onQueryChange: (value: string) => void;
}) {
  return (
    <View style={styles.searchHeader}>
      <Pressable accessibilityLabel={canReset ? "返回全部订单" : "返回我的"} accessibilityRole="button" hitSlop={touchTargets.compactHeaderHitSlop} onPress={onBack} style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}><AppIcon color={colors.ink} name="back" size={22} /></Pressable>
      <TextInput accessibilityLabel={copy.searchPlaceholder} clearButtonMode="while-editing" editable={!readOnly} maxLength={80} onChangeText={onQueryChange} onSubmitEditing={() => Keyboard.dismiss()} placeholder={copy.searchPlaceholder} placeholderTextColor={colors.muted} returnKeyType="search" style={styles.searchInput} value={query} />
      <Pressable accessibilityHint="按当前关键词筛选并关闭键盘" accessibilityRole="button" accessibilityState={{ disabled: readOnly }} disabled={readOnly} onPress={() => Keyboard.dismiss()} style={({ pressed }) => [styles.searchButton, readOnly && styles.searchButtonDisabled, pressed && !readOnly && styles.pressed]}><Text style={styles.searchButtonText}>{copy.searchAction}</Text></Pressable>
    </View>
  );
}

function OrderCard({ order, onOpen }: { readonly order: CommerceOrderSummary; readonly onOpen: () => void }) {
  const itemTitle = order.firstItem?.productName ?? "订单商品信息待恢复";
  return (
    <Pressable accessibilityHint="打开并重新读取订单详情" accessibilityLabel={`${commerceOrderStatusLabel[order.status]}，${itemTitle}，${formatCommerceMoney(order.total, order.currency)}，${copy.orderDate}${formatCommerceDate(order.createdAt)}`} accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.orderCard, pressed && styles.pressed]}>
      <View style={styles.orderMain}>
        {order.firstItem?.productImage ? <Image accessible={false} source={{ uri: order.firstItem.productImage }} style={styles.orderImage} /> : <View style={styles.orderImagePlaceholder}><Text style={styles.orderImagePlaceholderText}>IDO</Text></View>}
        <View style={styles.orderCopy}><Text style={styles.orderState}>{commerceOrderStatusLabel[order.status]}</Text><Text numberOfLines={2} style={styles.orderTitle}>{itemTitle}{order.itemCount > 1 ? ` 等 ${order.itemCount} 件` : ""}</Text><Text style={styles.orderPrice}>{formatCommerceMoney(order.total, order.currency)}</Text></View>
      </View>
      <View style={styles.orderFooter}><Text style={styles.orderDate}>{copy.orderDate} {formatCommerceDate(order.createdAt)}</Text><View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.orderAction}><Text style={styles.orderActionText}>{copy.viewDetails}</Text></View></View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  searchHeader: { minHeight: 64, paddingLeft: spacing.xxs, paddingRight: spacing.sm, paddingVertical: spacing.xs, flexDirection: "row", alignItems: "center", backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  backButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  searchInput: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  searchButton: { minWidth: 66, minHeight: touchTargets.minimum, marginLeft: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  searchButtonDisabled: { opacity: 0.4 },
  searchButtonText: { ...typography.body, color: colors.inverse, fontWeight: "800" },
  statusRow: { minHeight: 100, flexDirection: "row", alignItems: "stretch", backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  statusEntry: { flex: 1, minWidth: 0, minHeight: 88, paddingVertical: spacing.xs, borderRadius: radii.md, alignItems: "center", justifyContent: "center" },
  statusEntrySelected: { backgroundColor: colors.raisedSurface },
  iconZone: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  statusIcon: { width: 24, height: 24, resizeMode: "contain" },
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
  emptyState: { flex: 1, minHeight: 240, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl },
  emptyMark: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: spacing.md },
  emptyBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  listFooter: { gap: spacing.sm, marginTop: spacing.sm },
  pageFailure: { borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.md },
  pageFailureTitle: { ...typography.body, color: colors.ink, fontWeight: "900" },
  pageFailureBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  pageFailureTrace: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  loadMoreButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  loadMoreButtonDisabled: { opacity: 0.58 },
  loadMoreButtonText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  pageEnd: { ...typography.small, color: colors.muted, textAlign: "center", paddingVertical: spacing.xs },
  refreshButton: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  refreshButtonText: { ...typography.label, color: colors.ink },
  pressed: { opacity: 0.62 },
});
