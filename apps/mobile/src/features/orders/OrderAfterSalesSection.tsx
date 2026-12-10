import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";

import type { AfterSaleRequest, AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import { listAccountAfterSales } from "../../shared/afterSales/afterSalesRepository.ts";
import { afterSaleApplyEligible, commerceOrderStatusLabel, formatCommerceDate } from "../../shared/commerce/commercePresentation.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import { afterSalesLifecycle } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { OutlineIcon } from "../../shared/ui/OutlineIcon";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import type { useCommerceOrders } from "../commerce/useCommerceReads.ts";

const copy = consumerPages.afterSales;
const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款",
  refund_only: copy.refund,
  return_refund: copy.returnRefund,
  exchange: copy.exchange,
  reship: copy.replace,
};

function orderStatusTone(status: CommerceOrderSummary["status"]): string {
  if (status === "paid" || status === "processing") return colors.teal;
  if (status === "shipped") return colors.info;
  if (status === "completed") return colors.ink;
  return colors.muted;
}

function recordStatusTone(status: AfterSaleRequest["status"]): string {
  if (status === "refund_confirmed" || status === "resolved") return colors.teal;
  if (status === "merchant_rejected" || status === "rejected" || status === "refund_failed") return colors.rose;
  return colors.ink;
}

export function OrderAfterSalesSection({
  horizontalPadding,
  orders,
  query,
  onAuthenticate,
  onOpenApply,
  onOpenRecord,
}: {
  readonly horizontalPadding: number;
  readonly orders: ReturnType<typeof useCommerceOrders>;
  readonly query: string;
  readonly onAuthenticate: () => void;
  readonly onOpenApply: (orderId: string) => void;
  readonly onOpenRecord: (orderId: string, requestId: string) => void;
}) {
  const session = useMobileSession();
  const binding = session.status === "authenticated" ? session.sessionBinding : null;
  const gate = useScreenRequestGate(Boolean(binding));
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  // User-approved default order: "可申请订单" first, "售后记录" second.
  const [subTab, setSubTab] = useState<"eligible" | "records">("eligible");
  const [records, setRecords] = useState<readonly AfterSaleRequest[]>([]);
  const [recordsCursor, setRecordsCursor] = useState<string | null>(null);
  const [recordsBusy, setRecordsBusy] = useState(false);
  const [recordsError, setRecordsError] = useState<string | null>(null);
  const [recordsLoaded, setRecordsLoaded] = useState(false);
  const lastAutoLoadCursorRef = useRef<string | null>(null);

  const loadRecords = useCallback(async (older = false) => {
    if (!binding) return;
    if (older && (!recordsCursor || recordsBusy)) return;
    setRecordsBusy(true);
    setRecordsError(null);
    try {
      const page = await listAccountAfterSales(
        gate.client,
        binding,
        () => mounted.current && gate.isActive() ? binding : null,
        older ? recordsCursor : null,
      );
      if (!mounted.current) return;
      setRecords(current => older
        ? [...current, ...page.items.filter(item => !current.some(prev => prev.id === item.id))]
        : page.items);
      setRecordsCursor(page.next_cursor);
      setRecordsLoaded(true);
    } catch (error) {
      if (mounted.current) setRecordsError(error instanceof Error ? error.message : afterSalesLifecycle.readFailure);
    } finally {
      if (mounted.current) setRecordsBusy(false);
    }
  }, [binding, gate.client, gate.isActive, recordsBusy, recordsCursor]);

  useEffect(() => {
    if (!binding || !gate.active) return;
    if (subTab === "records" || !recordsLoaded) {
      void loadRecords(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch on mount/tab switch/revision.
  }, [binding, gate.active, gate.revision, subTab]);

  const eligibleOrders = useMemo(() => {
    if (orders.state.status !== "content") return [];
    return orders.state.data.items.filter(order => {
      if (!afterSaleApplyEligible(order)) return false;
      if (!query) return true;
      const haystack = `${order.number} ${order.firstItem?.productName ?? ""}`.toLocaleLowerCase("zh-CN");
      return haystack.includes(query);
    });
  }, [orders.state, query]);

  const filteredRecords = useMemo(() => {
    if (!query) return records;
    return records.filter(item => {
      const haystack = `${item.request_no} ${item.reason} ${item.store_name ?? ""}`.toLocaleLowerCase("zh-CN");
      return haystack.includes(query);
    });
  }, [records, query]);

  const nextOrdersCursor = orders.state.status === "content" ? orders.state.data.nextCursor : null;
  const { loadMore, loadingMore, loadMoreFailure } = orders;
  useEffect(() => {
    if (subTab !== "eligible" || !nextOrdersCursor || eligibleOrders.length > 0 || loadingMore || loadMoreFailure) return;
    if (lastAutoLoadCursorRef.current === nextOrdersCursor) return;
    lastAutoLoadCursorRef.current = nextOrdersCursor;
    loadMore();
  }, [eligibleOrders.length, loadMore, loadMoreFailure, loadingMore, nextOrdersCursor, subTab]);

  if (!binding) {
    return (
      <View style={styles.centerState}>
        <Text style={styles.emptyTitle}>登录后查看退款与售后</Text>
        <Pressable accessibilityRole="button" onPress={onAuthenticate} style={({ pressed }) => [styles.primaryButton, pressed && styles.pressed]}>
          <Text style={styles.primaryButtonText}>安全登录</Text>
        </Pressable>
      </View>
    );
  }

  const ordersError = orders.state.status === "offline" || orders.state.status === "error"
    ? orders.state.message
    : orders.loadMoreFailure?.message ?? null;
  const ordersLoading = orders.state.status === "loading" || orders.loadingMore;

  return (
    <View style={styles.root}>
      <View style={[styles.segmentBar, { paddingHorizontal: horizontalPadding }]}>
        <View accessibilityRole="tablist" style={styles.segmented}>
          {([
            { id: "eligible", label: `可申请订单${eligibleOrders.length ? ` (${eligibleOrders.length})` : ""}` },
            { id: "records", label: `售后记录${filteredRecords.length ? ` (${filteredRecords.length})` : ""}` },
          ] as const).map(tab => {
            const active = subTab === tab.id;
            return (
              <Pressable
                key={tab.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => setSubTab(tab.id)}
                style={[styles.segmentItem, active && styles.segmentItemActive]}
              >
                <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{tab.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      {subTab === "eligible" ? (
        <ScrollView
          contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }]}
          refreshControl={<RefreshControl refreshing={false} onRefresh={() => { lastAutoLoadCursorRef.current = null; orders.retry(); }} accessibilityLabel="刷新可申请订单" />}
          showsVerticalScrollIndicator={false}
        >
          {ordersLoading && !eligibleOrders.length ? <OrdersSkeleton label="正在读取可申请订单" count={2} /> : null}
          {eligibleOrders.map(order => {
            const itemTitle = order.firstItem?.productName ?? order.number;
            return (
              <Pressable
                key={order.id}
                accessibilityRole="button"
                accessibilityLabel={`申请售后，${itemTitle}`}
                onPress={() => onOpenApply(order.id)}
                style={({ pressed }) => [styles.card, pressed && styles.pressed]}
              >
                <View style={styles.cardHeader}>
                  <Text style={styles.caption}>{formatCommerceDate(order.createdAt)}</Text>
                  <Text style={[styles.statusText, { color: orderStatusTone(order.status) }]}>{commerceOrderStatusLabel[order.status]}</Text>
                </View>
                <View style={styles.cardMain}>
                  {order.firstItem?.productImage
                    ? <RemoteImage uri={order.firstItem.productImage} label={itemTitle} usage="thumbnail" resizeMode="cover" style={styles.thumb} />
                    : <View style={styles.thumbPlaceholder}><OutlineIcon name="package" size={20} color={colors.muted} /></View>}
                  <View style={styles.cardCopy}>
                    <Text numberOfLines={2} style={styles.cardTitle}>{itemTitle}</Text>
                    <Text style={styles.caption}>{order.itemCount > 1 ? `共 ${order.itemCount} 件商品` : "共 1 件"}</Text>
                  </View>
                  <View style={styles.priceCol}>
                    <Text style={styles.price}>{formatMoney(order.total, order.currency)}</Text>
                    <Text style={styles.caption}>实付</Text>
                  </View>
                </View>
                <View style={styles.cardFoot}>
                  <Text style={styles.caption}>单号 {order.number.slice(-8)}</Text>
                  <View style={styles.applyPill}><Text style={styles.applyPillText}>申请售后</Text></View>
                </View>
              </Pressable>
            );
          })}
          {ordersError ? (
            <View accessibilityRole="alert" style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>{ordersError}</Text>
              <Pressable accessibilityRole="button" onPress={() => { lastAutoLoadCursorRef.current = null; if (orders.loadMoreFailure) orders.loadMore(); else orders.retry(); }} style={styles.outlineButton}>
                <Text style={styles.outlineButtonText}>重新读取</Text>
              </Pressable>
            </View>
          ) : null}
          {!ordersLoading && !ordersError && nextOrdersCursor ? (
            <Pressable accessibilityRole="button" onPress={orders.loadMore} style={styles.moreButton}>
              <Text style={styles.outlineButtonText}>加载更多订单</Text>
            </Pressable>
          ) : null}
          {!ordersLoading && !ordersError && !nextOrdersCursor && eligibleOrders.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>{query ? "没有匹配的可申请订单" : copy.noEligibleOrder}</Text>
            </View>
          ) : null}
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={[styles.listContent, { paddingHorizontal: horizontalPadding }]}
          refreshControl={<RefreshControl refreshing={recordsBusy && records.length > 0} onRefresh={() => void loadRecords(false)} accessibilityLabel="刷新售后记录" />}
          showsVerticalScrollIndicator={false}
        >
          {recordsError ? (
            <View accessibilityRole="alert" style={styles.errorBanner}>
              <Text style={styles.errorText}>{recordsError}</Text>
              <Pressable accessibilityRole="button" onPress={() => void loadRecords(false)} style={styles.outlineButton}>
                <Text style={styles.outlineButtonText}>重试</Text>
              </Pressable>
            </View>
          ) : null}
          {recordsBusy && !records.length ? <OrdersSkeleton label="正在读取售后记录" count={2} /> : null}
          {filteredRecords.map(item => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`查看售后 ${item.request_no}`}
              onPress={() => onOpenRecord(item.order_id, item.id)}
              style={({ pressed }) => [styles.card, pressed && styles.pressed]}
            >
              <View style={styles.cardHeader}>
                <Text style={styles.caption}>售后单 {item.request_no}</Text>
                <Text style={[styles.statusText, { color: recordStatusTone(item.status) }]}>{afterSalesLifecycle.status[item.status]}</Text>
              </View>
              <View style={styles.recordBody}>
                <View style={styles.recordTitleRow}>
                  <Text numberOfLines={1} style={styles.cardTitle}>{typeLabels[item.request_type] ?? copy.title}</Text>
                  <Text style={styles.price}>{formatMoney(item.approved_amount ?? item.requested_amount, "CNY")}</Text>
                </View>
                <Text numberOfLines={2} style={styles.caption}>{item.reason}</Text>
              </View>
              <View style={styles.cardFoot}>
                <Text style={styles.caption}>{formatCommerceDate(item.updated_at)}</Text>
                <Text style={styles.chevron}>查看进度 ›</Text>
              </View>
            </Pressable>
          ))}
          {recordsCursor && !recordsBusy ? (
            <Pressable accessibilityRole="button" onPress={() => void loadRecords(true)} style={styles.moreButton}>
              <Text style={styles.outlineButtonText}>{afterSalesLifecycle.more}</Text>
            </Pressable>
          ) : null}
          {!recordsBusy && !recordsError && filteredRecords.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyTitle}>{query ? "没有匹配的售后记录" : afterSalesLifecycle.noRequests}</Text>
            </View>
          ) : null}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  segmentBar: { paddingVertical: spacing.sm, backgroundColor: colors.canvas },
  segmented: { flexDirection: "row", backgroundColor: colors.softFill, borderRadius: radii.sm, padding: 3, gap: 3 },
  segmentItem: { flex: 1, minHeight: 36, borderRadius: radii.xs, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  segmentItemActive: { backgroundColor: colors.surface, ...shadows.card },
  segmentText: { ...typography.small, color: colors.muted, fontWeight: "600" },
  segmentTextActive: { color: colors.ink, fontWeight: "800" },
  listContent: { paddingBottom: spacing.xl, gap: spacing.sm },
  card: { borderRadius: radii.md, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xxs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, ...shadows.card },
  cardHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingBottom: spacing.xs, marginBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  statusText: { ...typography.small, fontWeight: "700" },
  cardMain: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  thumb: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill },
  thumbPlaceholder: { width: 64, height: 64, borderRadius: radii.sm, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  cardCopy: { flex: 1, minWidth: 0, gap: spacing.xxs },
  cardTitle: { ...typography.body, color: colors.ink, fontWeight: "700", flexShrink: 1 },
  priceCol: { alignItems: "flex-end", flexShrink: 0 },
  price: { fontSize: 15, lineHeight: 20, fontWeight: "800", color: colors.ink },
  recordBody: { gap: spacing.xxs },
  recordTitleRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  cardFoot: { minHeight: touchTargets.minimum, marginTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  applyPill: { minHeight: 32, borderRadius: radii.xs, backgroundColor: colors.ink, paddingHorizontal: 14, alignItems: "center", justifyContent: "center" },
  applyPillText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  chevron: { ...typography.small, color: colors.muted, fontWeight: "600" },
  caption: { ...typography.caption, color: colors.muted },
  centerState: { flex: 1, alignItems: "center", justifyContent: "center", padding: spacing.xl, gap: spacing.md },
  emptyBox: { minHeight: 220, alignItems: "center", justifyContent: "center", padding: spacing.xl, gap: spacing.sm },
  emptyTitle: { ...typography.body, color: colors.muted, fontWeight: "600", textAlign: "center" },
  errorBanner: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.md, gap: spacing.sm },
  errorText: { ...typography.small, color: colors.rose },
  primaryButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.lg, borderRadius: radii.sm, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  primaryButtonText: { ...typography.label, color: colors.inverse },
  outlineButton: { minHeight: touchTargets.minimum, paddingHorizontal: spacing.md, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  outlineButtonText: { ...typography.label, color: colors.ink },
  moreButton: { minHeight: touchTargets.minimum, borderRadius: radii.xs, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" },
  pressed: { opacity: 0.65 },
});
