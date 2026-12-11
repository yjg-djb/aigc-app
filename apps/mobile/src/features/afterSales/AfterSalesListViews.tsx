import { Pressable, ScrollView, Text, View } from "react-native";

import type { AfterSaleRequest, AfterSaleType } from "../../../../../clients/after-sales/contract.ts";
import { commerceOrderStatusLabel, formatCommerceDate } from "../../shared/commerce/commercePresentation.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CommerceOrderSummary } from "../../shared/commerce/commerceTypes.ts";
import { afterSalesLifecycle } from "../../shared/messages/afterSales.ts";
import { consumerPages } from "../../shared/messages/consumerPages";
import { colors } from "../../shared/theme/tokens";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { afterSalesStyles as styles } from "./afterSalesStyles.ts";

const copy = consumerPages.afterSales;
const typeLabels: Readonly<Record<AfterSaleType, string>> = {
  cancel_refund: "取消退款", refund_only: copy.refund, return_refund: copy.returnRefund, exchange: copy.exchange, reship: copy.replace,
};

function orderStatusTone(status: CommerceOrderSummary["status"]): string {
  if (status === "paid" || status === "processing") return colors.teal;
  if (status === "shipped") return colors.info;
  if (status === "completed") return colors.ink;
  return colors.muted;
}

export function OrderSelector({ orders, loading, error, hasMore, onLoadMore, onRetry, onSelect }: {
  readonly orders: readonly CommerceOrderSummary[]; readonly loading: boolean; readonly error: string | null;
  readonly hasMore: boolean; readonly onLoadMore: () => void; readonly onRetry: () => void; readonly onSelect: (id: string) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.selector} showsVerticalScrollIndicator={false}>
      {orders.map(order => (
        <Pressable key={order.id} accessibilityRole="button" onPress={() => onSelect(order.id)} style={({ pressed }) => [styles.orderOptionCard, pressed && styles.pressed]}>
          <View style={styles.optionTop}>
            <Text style={styles.caption}>{formatCommerceDate(order.createdAt)}</Text>
            <Text style={[styles.optionStatus, { color: orderStatusTone(order.status) }]}>{commerceOrderStatusLabel[order.status]}</Text>
          </View>
          <View style={styles.optionMid}>
            {order.firstItem?.productImage ? <RemoteImage uri={order.firstItem.productImage} label={order.firstItem.productName} usage="thumbnail" resizeMode="cover" style={styles.optionThumb} /> : <View style={styles.optionThumb} />}
            <View style={styles.orderCopy}>
              <Text numberOfLines={2} style={styles.orderTitle}>{order.firstItem?.productName ?? order.number}</Text>
              <Text style={styles.caption}>{order.itemCount > 1 ? `共 ${order.itemCount} 件商品` : "共 1 件"}</Text>
            </View>
            <View style={styles.optionPriceCol}>
              <Text style={styles.optionPrice}>{formatMoney(order.total, order.currency)}</Text>
              <Text style={styles.caption}>实付</Text>
            </View>
          </View>
          <View style={styles.optionFoot}>
            <Text style={styles.caption}>单号 {order.number.slice(-8)}</Text>
            <View style={styles.applyPill}><Text style={styles.applyPillText}>申请售后</Text></View>
          </View>
        </Pressable>
      ))}
      {loading ? <Text style={styles.info}>{copy.loadingOrder}</Text> : null}
      {error ? <View accessibilityRole="alert" style={styles.emptyBox}><Text style={styles.emptyTitle}>{error}</Text><Pressable accessibilityRole="button" onPress={onRetry} style={styles.retryPill}><Text style={styles.applyPillText}>重新读取</Text></Pressable></View> : null}
      {!loading && !error && hasMore ? <Pressable accessibilityRole="button" onPress={onLoadMore} style={styles.loadMore}><Text style={styles.info}>加载更多订单</Text></Pressable> : null}
      {!loading && !error && !hasMore && orders.length === 0 ? <View style={styles.emptyBox}><Text style={styles.emptyTitle}>{copy.noEligibleOrder}</Text></View> : null}
    </ScrollView>
  );
}

export function RecordsList({ records, loading, error, hasMore, onLoadMore, onOpen }: {
  readonly records: readonly AfterSaleRequest[]; readonly loading: boolean; readonly error: string | null;
  readonly hasMore: boolean; readonly onLoadMore: () => void; readonly onOpen: (item: AfterSaleRequest) => void;
}) {
  return (
    <ScrollView contentContainerStyle={styles.selector} showsVerticalScrollIndicator={false}>
      {error ? <View accessibilityRole="alert" style={[styles.feedback, styles.error]}><Text style={styles.feedbackText}>{error}</Text></View> : null}
      {loading && !records.length ? <Text style={styles.info}>{copy.loadingOrder}</Text> : records.length ? records.map(item => (
        <Pressable key={item.id} accessibilityRole="button" onPress={() => onOpen(item)} style={({ pressed }) => [styles.orderOptionCard, pressed && styles.pressed]}>
          <View style={styles.optionTop}>
            <Text style={styles.caption}>售后单 {item.request_no}</Text>
            <Text style={[styles.optionStatus, { color: item.status === "refund_confirmed" || item.status === "resolved" ? colors.teal : item.status === "merchant_rejected" || item.status === "rejected" ? colors.rose : colors.ink }]}>{afterSalesLifecycle.status[item.status]}</Text>
          </View>
          <View style={styles.recordMid}>
            <Text numberOfLines={2} style={styles.orderTitle}>{typeLabels[item.request_type] ?? copy.title} · {formatMoney(item.requested_amount, "CNY")}</Text>
            <Text numberOfLines={1} style={styles.caption}>{item.reason}</Text>
          </View>
          <View style={styles.optionFoot}>
            <Text style={styles.caption}>{formatCommerceDate(item.updated_at)}</Text>
            <View style={styles.applyPill}><Text style={styles.applyPillText}>查看进度</Text></View>
          </View>
        </Pressable>
      )) : !loading && !error ? <View style={styles.emptyBox}><Text style={styles.emptyTitle}>{afterSalesLifecycle.noRequests}</Text></View> : null}
      {hasMore ? <Pressable accessibilityRole="button" disabled={loading} onPress={onLoadMore} style={styles.moreButton}><Text style={styles.buttonText}>{loading ? copy.refreshing : afterSalesLifecycle.more}</Text></Pressable> : null}
    </ScrollView>
  );
}
