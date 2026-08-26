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
import type { CommerceOrder } from "../../shared/commerce/commerceTypes.ts";
import { zhCN } from "../../shared/messages/zh-CN.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { CommerceReadStateView } from "../commerce/CommerceReadStateView.tsx";
import { useCommerceOrders } from "../commerce/useCommerceReads.ts";

const copy = zhCN.entries.orders;

const statusEntries: readonly {
  id: Exclude<CommerceOrderFilter, "all"> | "after_sales";
  icon: number;
  label: string;
}[] = [
  { id: "pending_payment", label: "待支付", icon: require("../../../assets/order-payment.png") },
  { id: "pending_shipment", label: "待发货", icon: require("../../../assets/order-shipment.png") },
  { id: "pending_receipt", label: "待收货", icon: require("../../../assets/order-receipt.png") },
  { id: "completed", label: "已完成", icon: require("../../../assets/order-review.png") },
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

  if (orders.state.status !== "content") {
    const body = orders.state.status === "loading"
      ? "正在从订单服务重新核对状态、金额与履约信息。"
      : orders.state.status === "empty"
        ? "订单服务没有返回当前账号的订单。这里不会用演示数据补位。"
        : orders.state.status === "offline"
          ? `${orders.state.message} 未展示任何本地演示订单。`
          : orders.state.message;
    const title = orders.state.status === "loading"
      ? "正在读取订单"
      : orders.state.status === "empty"
        ? "暂无真实订单"
        : orders.state.status === "authentication-required"
          ? "需要安全登录"
          : orders.state.status === "offline"
            ? "当前网络不可用"
            : "订单读取失败";
    const authenticationRequired = orders.state.status === "authentication-required";
    const retryableFailure = orders.state.status !== "loading" && orders.state.status !== "empty" && orders.state.retryable;
    return (
      <View style={styles.screen}>
        <SearchHeader canReset={false} query="" readOnly onBack={onBack} onQueryChange={() => undefined} />
        <CommerceReadStateView
          busy={orders.state.status === "loading"}
          title={title}
          body={body}
          failure={orders.state.status === "loading" || orders.state.status === "empty" ? undefined : orders.state}
          actionLabel={authenticationRequired ? (session.status === "unverified" ? "重新验号" : "安全登录") : orders.state.status === "loading" ? undefined : retryableFailure || orders.state.status === "empty" ? "重新读取" : "返回我的"}
          onAction={orders.state.status === "loading" ? undefined : authenticationRequired ? () => void authenticate() : retryableFailure || orders.state.status === "empty" ? orders.retry : onBack}
        />
      </View>
    );
  }

  return <OrderCenterContent orders={orders.state.data} onAfterSales={onAfterSales} onBack={onBack} onOpenOrder={onOpenOrder} onRefresh={orders.retry} />;
}

function OrderCenterContent({ orders, onAfterSales, onBack, onOpenOrder, onRefresh }: {
  readonly orders: readonly CommerceOrder[];
  readonly onAfterSales: () => void;
  readonly onBack: () => void;
  readonly onOpenOrder: (orderId: string) => void;
  readonly onRefresh: () => void;
}) {
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<CommerceOrderFilter>("all");
  const [query, setQuery] = useState("");
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const normalizedQuery = query.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  const visibleOrders = useMemo(() => orders.filter((order) => {
    const haystack = `${order.number} ${order.items.map((item) => item.productName).join(" ")}`.toLocaleLowerCase("zh-CN");
    return matchesCommerceOrderFilter(order.status, filter) && (!normalizedQuery || haystack.includes(normalizedQuery));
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
          if (entry.id !== "after_sales") {
            const filterId = entry.id;
            count = orders.filter((order) => matchesCommerceOrderFilter(order.status, filterId)).length;
          }
          const selected = entry.id !== "after_sales" && filter === entry.id;
          return (
            <Pressable
              key={entry.id}
              accessibilityLabel={entry.id === "after_sales" ? entry.label : `${entry.label}，${count ? `${count}${copy.countSuffix}` : "暂无订单"}`}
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
      <FlatList
        contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }, !visibleOrders.length && styles.emptyListContent]}
        data={visibleOrders}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        keyExtractor={(order) => order.id}
        ListHeaderComponent={<View style={styles.listHeader}><Text accessibilityRole="header" style={styles.listTitle}>{sectionTitle}</Text><Text style={styles.listCount}>{visibleOrders.length}{copy.countSuffix}</Text></View>}
        ListEmptyComponent={<View accessibilityRole="summary" style={styles.emptyState}><View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.emptyMark}><AppIcon color={colors.muted} name="check" size={24} /></View><Text style={styles.emptyTitle}>没有匹配订单</Text><Text style={styles.emptyBody}>{normalizedQuery ? "请更换订单号或商品关键词。" : "当前筛选下没有订单。"}</Text></View>}
        ListFooterComponent={<Pressable accessibilityRole="button" onPress={onRefresh} style={({ pressed }) => [styles.refreshButton, pressed && styles.pressed]}><Text style={styles.refreshButtonText}>重新读取服务端</Text></Pressable>}
        renderItem={({ item }) => <OrderCard order={item} onOpen={() => onOpenOrder(item.id)} />}
        showsVerticalScrollIndicator={false}
      />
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

function OrderCard({ order, onOpen }: { readonly order: CommerceOrder; readonly onOpen: () => void }) {
  const firstItem = order.items[0];
  const itemTitle = firstItem?.productName ?? "订单商品信息待恢复";
  return (
    <Pressable accessibilityHint="打开并重新读取订单详情" accessibilityLabel={`${commerceOrderStatusLabel[order.status]}，${itemTitle}，${formatCommerceMoney(order.total, order.currency)}，${copy.orderDate}${formatCommerceDate(order.createdAt)}`} accessibilityRole="button" onPress={onOpen} style={({ pressed }) => [styles.orderCard, pressed && styles.pressed]}>
      <View style={styles.orderMain}>
        {firstItem?.productImage ? <Image accessible={false} source={{ uri: firstItem.productImage }} style={styles.orderImage} /> : <View style={styles.orderImagePlaceholder}><Text style={styles.orderImagePlaceholderText}>IDO</Text></View>}
        <View style={styles.orderCopy}><Text style={styles.orderState}>{commerceOrderStatusLabel[order.status]}</Text><Text numberOfLines={2} style={styles.orderTitle}>{itemTitle}{order.items.length > 1 ? ` 等 ${order.items.length} 件` : ""}</Text><Text style={styles.orderPrice}>{formatCommerceMoney(order.total, order.currency)}</Text></View>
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
  refreshButton: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderRadius: radii.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  refreshButtonText: { ...typography.label, color: colors.ink },
  pressed: { opacity: 0.62 },
});
