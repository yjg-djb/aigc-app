import { useMemo, useState } from "react";
import {
  Image,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";

import { demoOrders, type DemoOrder, type DemoOrderStatus } from "../../shared/catalog/demoOrders";
import { zhCN } from "../../shared/messages/zh-CN";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens";

const copy = zhCN.entries.orders;
type OrderFilter = "all" | DemoOrderStatus;

const statusEntries: readonly {
  id: DemoOrderStatus | "after_sales";
  icon: number;
}[] = [
  { id: "pending_payment", icon: require("../../../assets/order-payment.png") },
  { id: "pending_shipment", icon: require("../../../assets/order-shipment.png") },
  { id: "pending_receipt", icon: require("../../../assets/order-receipt.png") },
  { id: "pending_review", icon: require("../../../assets/order-review.png") },
  { id: "after_sales", icon: require("../../../assets/order-after-sales.png") },
] as const;

type OrderCenterScreenProps = {
  onAfterSales: () => void;
  onBack: () => void;
  onOpenOrder: (number: string) => void;
};

export function OrderCenterScreen({ onAfterSales, onBack, onOpenOrder }: OrderCenterScreenProps) {
  const { width } = useWindowDimensions();
  const [filter, setFilter] = useState<OrderFilter>("all");
  const [query, setQuery] = useState("");
  const horizontalPadding = width >= 430 ? spacing.lg : spacing.md;
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const visibleOrders = useMemo(
    () => demoOrders.filter((order) => {
      const matchesFilter = filter === "all" || order.status === filter;
      const matchesQuery = !normalizedQuery || `${order.number} ${order.title}`.toLocaleLowerCase("zh-CN").includes(normalizedQuery);
      return matchesFilter && matchesQuery;
    }),
    [filter, normalizedQuery],
  );

  const handleBack = () => {
    if (filter !== "all" || query) {
      setFilter("all");
      setQuery("");
      Keyboard.dismiss();
      return;
    }
    onBack();
  };

  const sectionTitle = filter === "all" ? copy.all : copy.statuses[filter];
  const emptyCopy = normalizedQuery
    ? copy.empty.noResults
    : filter === "pending_receipt"
      ? copy.empty.pending_receipt
      : copy.empty.pending_review;

  return (
    <View style={styles.screen}>
      <View style={styles.searchHeader}>
        <Pressable
          accessibilityLabel={filter === "all" && !query ? "返回我的" : "返回全部订单"}
          accessibilityRole="button"
          hitSlop={touchTargets.compactHeaderHitSlop}
          onPress={handleBack}
          style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
        >
          <Text style={styles.backIcon}>‹</Text>
        </Pressable>
        <TextInput
          accessibilityLabel={copy.searchPlaceholder}
          clearButtonMode="while-editing"
          maxLength={80}
          onChangeText={setQuery}
          onSubmitEditing={() => Keyboard.dismiss()}
          placeholder={copy.searchPlaceholder}
          placeholderTextColor={colors.muted}
          returnKeyType="search"
          style={styles.searchInput}
          value={query}
        />
        <Pressable
          accessibilityHint="按当前关键词筛选并关闭键盘"
          accessibilityRole="button"
          onPress={() => Keyboard.dismiss()}
          style={({ pressed }) => [styles.searchButton, pressed && styles.pressed]}
        >
          <Text style={styles.searchButtonText}>{copy.searchAction}</Text>
        </Pressable>
      </View>

      <View style={styles.statusRow}>
        {statusEntries.map((entry) => {
          const count = entry.id === "after_sales" ? 0 : demoOrders.filter((order) => order.status === entry.id).length;
          const selected = entry.id !== "after_sales" && filter === entry.id;
          const label = copy.statuses[entry.id];
          return (
            <Pressable
              key={entry.id}
              accessibilityLabel={entry.id === "after_sales" ? label : `${label}，${count ? `${count}${copy.countSuffix}` : "暂无订单"}`}
              accessibilityRole="button"
              accessibilityState={entry.id === "after_sales" ? undefined : { selected }}
              onPress={() => entry.id === "after_sales" ? onAfterSales() : setFilter(entry.id)}
              style={({ pressed }) => [styles.statusEntry, selected && styles.statusEntrySelected, pressed && styles.pressed]}
            >
              <View style={styles.iconZone}>
                <Image accessible={false} source={entry.icon} style={styles.statusIcon} />
                {entry.id === "pending_payment" && count > 0 ? (
                  <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.badge}>
                    <Text style={styles.badgeText}>{count > 9 ? "9+" : count}</Text>
                  </View>
                ) : null}
              </View>
              <Text numberOfLines={2} style={[styles.statusLabel, selected && styles.statusLabelSelected]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      <ScrollView
        contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }]}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.listHeader}>
          <Text accessibilityRole="header" style={styles.listTitle}>{sectionTitle}</Text>
          <Text style={styles.listCount}>{visibleOrders.length}{copy.countSuffix}</Text>
        </View>
        {visibleOrders.length ? (
          <View style={styles.orderList}>
            {visibleOrders.map((order) => <OrderCard key={order.number} onOpen={() => onOpenOrder(order.number)} order={order} />)}
          </View>
        ) : (
          <View accessibilityRole="summary" style={styles.emptyState}>
            <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.emptyMark}><Text style={styles.emptyMarkText}>✓</Text></View>
            <Text style={styles.emptyTitle}>{emptyCopy.title}</Text>
            <Text style={styles.emptyBody}>{emptyCopy.body}</Text>
          </View>
        )}
        <Text style={styles.footer}>{copy.demoFooter}</Text>
      </ScrollView>
    </View>
  );
}

function OrderCard({ order, onOpen }: { order: DemoOrder; onOpen: () => void }) {
  return (
    <Pressable
      accessibilityHint="打开订单详情"
      accessibilityLabel={`${order.state}，${order.title}，${order.price.toLocaleString("zh-CN")}元，${copy.orderDate}${order.date}`}
      accessibilityRole="button"
      onPress={onOpen}
      style={({ pressed }) => [styles.orderCard, pressed && styles.pressed]}
    >
      <View style={styles.orderMain}>
        <Image accessible={false} source={order.image} style={styles.orderImage} />
        <View style={styles.orderCopy}>
          <Text style={styles.orderState}>{order.state}</Text>
          <Text style={styles.orderTitle}>{order.title}</Text>
          <Text style={styles.orderPrice}>¥{order.price.toLocaleString("zh-CN")}</Text>
        </View>
      </View>
      <View style={styles.orderFooter}>
        <Text style={styles.orderDate}>{copy.orderDate} {order.date.slice(5)}</Text>
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.orderAction}>
          <Text style={styles.orderActionText}>{copy.viewDetails}</Text>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  searchHeader: { minHeight: 64, paddingLeft: spacing.xxs, paddingRight: spacing.sm, paddingVertical: spacing.xs, flexDirection: "row", alignItems: "center", backgroundColor: colors.surface, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  backButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  backIcon: { color: colors.ink, fontSize: 38, lineHeight: 40, fontWeight: "300" },
  searchInput: { flex: 1, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, paddingHorizontal: spacing.md, ...typography.body, color: colors.ink },
  searchButton: { minWidth: 66, minHeight: touchTargets.minimum, marginLeft: spacing.xs, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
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
  listContent: { paddingTop: 12, paddingBottom: spacing.xl },
  listHeader: { minHeight: 30, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  listTitle: { ...typography.heading, color: colors.ink, fontWeight: "900" },
  listCount: { ...typography.small, color: colors.muted },
  orderList: { gap: 12, marginTop: spacing.xs },
  orderCard: { minHeight: 158, borderRadius: radii.lg, backgroundColor: colors.surface, padding: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  orderMain: { flexDirection: "row", alignItems: "flex-start" },
  orderImage: { width: 104, height: 104, borderRadius: radii.md, backgroundColor: colors.softFill, resizeMode: "cover" },
  orderCopy: { flex: 1, minWidth: 0, marginLeft: 14, paddingRight: 2 },
  orderState: { ...typography.body, color: colors.secondaryInk, fontWeight: "800" },
  orderTitle: { ...typography.heading, color: colors.ink, fontWeight: "900", marginTop: spacing.sm },
  orderPrice: { fontSize: 18, lineHeight: 24, color: colors.ink, fontWeight: "900", marginTop: spacing.md },
  orderFooter: { minHeight: touchTargets.minimum, marginTop: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  orderDate: { ...typography.small, color: colors.muted, flexShrink: 1 },
  orderAction: { minWidth: 92, minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, paddingHorizontal: spacing.sm, alignItems: "center", justifyContent: "center" },
  orderActionText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  emptyState: { minHeight: 240, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.xl },
  emptyMark: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  emptyMarkText: { color: colors.muted, fontSize: 24, lineHeight: 28 },
  emptyTitle: { ...typography.heading, color: colors.ink, marginTop: 14 },
  emptyBody: { ...typography.body, color: colors.muted, textAlign: "center", marginTop: spacing.xxs },
  footer: { ...typography.small, color: colors.muted, textAlign: "center", marginTop: spacing.xl },
  pressed: { opacity: 0.62 },
});
