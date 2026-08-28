import { Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import {
  commerceOrderStatusLabel,
  commercePaymentStatusLabel,
  formatCommerceDate,
  formatCommerceMoney,
} from "../../shared/commerce/commercePresentation.ts";
import type { CommerceOrder, CommerceOrderFulfillment, CommerceOrderItem } from "../../shared/commerce/commerceTypes.ts";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceOrder } from "./useCommerceReads.ts";

type Props = {
  readonly orderId: string;
  readonly onAfterSales: () => void;
  readonly onBack: () => void;
};

export function OrderDetailScreen({ orderId, onAfterSales, onBack }: Props) {
  const session = useMobileSession();
  const order = useCommerceOrder(orderId);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const subtitle = order.state.status === "content" ? order.state.data.number : "服务端权威读取";

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的订单" title="订单详情" subtitle={subtitle} onBack={onBack} />
      {order.state.status === "loading"
        ? <CommerceReadStateView busy title="正在核对订单" body="链接与本地路由不裁决订单状态，正在按订单标识重新读取服务端。" />
        : order.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要安全登录" body={order.state.message} failure={order.state} actionLabel={session.status === "unverified" ? "重新验号" : "安全登录"} onAction={() => void authenticate()} />
          : order.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={`${order.state.message} 未使用缓存或演示订单代替。`} failure={order.state} actionLabel="重新读取" onAction={order.retry} />
            : order.state.status === "error"
              ? <CommerceReadStateView title="订单详情读取失败" body={order.state.message} failure={order.state} actionLabel={order.state.retryable ? "重新读取" : "返回订单"} onAction={order.state.retryable ? order.retry : onBack} />
              : order.state.status === "empty"
                ? <CommerceReadStateView title="订单不存在" body="订单服务没有返回可访问的订单。" actionLabel="重新检查" onAction={order.retry} />
                : <OrderDetailContent order={order.state.data} onAfterSales={onAfterSales} onRefresh={order.retry} />}
    </View>
  );
}

function OrderDetailContent({ order, onAfterSales, onRefresh }: {
  readonly order: CommerceOrder;
  readonly onAfterSales: () => void;
  readonly onRefresh: () => void;
}) {
  const latestTracking = order.fulfillments.find((fulfillment) => fulfillment.trackingNumber) ?? null;
  const trackingCarrier = latestTracking?.trackingCarrier ?? order.trackingCarrier;
  const trackingNumber = latestTracking?.trackingNumber ?? order.trackingNumber;
  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View accessibilityLiveRegion="polite" style={styles.authorityCard}>
        <Text style={styles.authorityTitle}>服务端权威订单</Text>
        <Text style={styles.authorityBody}>页面每次进入都会按订单标识重新读取；支付、库存、履约与退款状态不由 App 本地推断。</Text>
      </View>

      <View style={styles.hero}>
        <View style={styles.heroIcon}><AppIcon color={colors.inverse} name={order.status === "completed" ? "check" : "cart"} size={20} /></View>
        <View style={styles.heroCopy}><Text style={styles.heroTitle}>{commerceOrderStatusLabel[order.status]}</Text><Text style={styles.heroBody}>支付状态：{commercePaymentStatusLabel[order.paymentStatus]}</Text></View>
      </View>

      {order.status === "pending_payment" ? (
        <View accessibilityRole="summary" style={styles.paymentBoundary}>
          <Text style={styles.paymentBoundaryTitle}>支付能力当前未开放</Text>
          <Text style={styles.paymentBoundaryBody}>该订单仍保持 pending_payment / unpaid。App 不会模拟支付成功，也不会在未接入真实支付渠道前推进订单。</Text>
        </View>
      ) : null}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>商品明细</Text>
        {order.items.map((item) => <OrderItemRow currency={order.currency} item={item} key={item.id} />)}
        <MetaRow label="商品金额" value={formatCommerceMoney(order.subtotal, order.currency)} />
        <MetaRow label="运费" value={formatCommerceMoney(order.shippingFee, order.currency)} />
        <MetaRow label="优惠" value={`-${formatCommerceMoney(order.discount, order.currency)}`} />
        <MetaRow emphasized label="订单合计" value={formatCommerceMoney(order.total, order.currency)} />
      </View>

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>订单记录</Text>
        <MetaRow label="订单编号" value={order.number} selectable />
        <MetaRow label="下单时间" value={formatCommerceDate(order.createdAt)} />
        {order.paymentDueAt ? <MetaRow label="待支付截止" value={formatCommerceDate(order.paymentDueAt)} /> : null}
        <MetaRow label="最近更新" value={formatCommerceDate(order.updatedAt)} />
        {order.paidAt ? <MetaRow label="支付确认" value={formatCommerceDate(order.paidAt)} /> : null}
        {order.processingAt ? <MetaRow label="开始处理" value={formatCommerceDate(order.processingAt)} /> : null}
        {order.shippedAt ? <MetaRow label="发货时间" value={formatCommerceDate(order.shippedAt)} /> : null}
        {order.completedAt ? <MetaRow label="完成时间" value={formatCommerceDate(order.completedAt)} /> : null}
        {order.cancelledAt ? <MetaRow label="取消时间" value={formatCommerceDate(order.cancelledAt)} /> : null}
        {order.expiredAt ? <MetaRow label="超时关闭" value={formatCommerceDate(order.expiredAt)} /> : null}
        {order.refundedAt ? <MetaRow label="退款时间" value={formatCommerceDate(order.refundedAt)} /> : null}
      </View>

      {order.address ? (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.sectionTitle}>收货信息</Text>
          <MetaRow label="收货人" value={`${order.address.recipient}  ${order.address.phone}`} />
          <MetaRow label="收货地址" value={`${order.address.province}${order.address.city}${order.address.district}${order.address.detail}`} />
        </View>
      ) : null}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>履约与物流</Text>
        {order.fulfillments.length ? order.fulfillments.map((fulfillment) => <FulfillmentRow fulfillment={fulfillment} key={fulfillment.id} />) : <Text style={styles.emptyCopy}>服务端尚未创建履约记录。</Text>}
        <MetaRow label="承运方" value={trackingCarrier ?? "服务端尚未提供"} />
        <MetaRow label="物流单号" value={trackingNumber ?? "服务端尚未提供"} selectable={Boolean(trackingNumber)} />
      </View>

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={onRefresh} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>重新读取订单</Text></Pressable>
        <Pressable accessibilityRole="button" onPress={onAfterSales} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>查看售后边界</Text></Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: true }} disabled style={[styles.action, styles.actionDisabled]}><Text style={styles.actionDisabledText}>支付入口未开放</Text></Pressable>
      </View>
    </ScrollView>
  );
}

function OrderItemRow({ currency, item }: { readonly currency: string; readonly item: CommerceOrderItem }) {
  return (
    <View style={styles.product}>
      {item.productImage ? <Image accessible={false} source={{ uri: item.productImage }} style={styles.productImage} /> : <View style={styles.productPlaceholder}><Text style={styles.productPlaceholderText}>IDO</Text></View>}
      <View style={styles.productCopy}><Text numberOfLines={2} style={styles.productTitle}>{item.productName}</Text><Text style={styles.productMeta}>{item.sku ? `SKU ${item.sku} · ` : ""}数量 {item.quantity}</Text><Text style={styles.productMeta}>{formatCommerceMoney(item.unitPrice, currency)} × {item.quantity}</Text></View>
      <Text style={styles.productPrice}>{formatCommerceMoney(item.lineTotal, currency)}</Text>
    </View>
  );
}

function FulfillmentRow({ fulfillment }: { readonly fulfillment: CommerceOrderFulfillment }) {
  return (
    <View style={styles.fulfillment}>
      <View style={styles.fulfillmentCopy}><Text style={styles.fulfillmentStore}>{fulfillment.storeName}</Text><Text style={styles.fulfillmentMeta}>状态：{commerceOrderStatusLabel[fulfillment.status]} · 更新于 {formatCommerceDate(fulfillment.updatedAt)}</Text></View>
      {fulfillment.trackingNumber ? <Text selectable style={styles.fulfillmentTracking}>{fulfillment.trackingCarrier ?? "物流"} {fulfillment.trackingNumber}</Text> : null}
    </View>
  );
}

function MetaRow({ label, value, emphasized = false, selectable = false }: { readonly label: string; readonly value: string; readonly emphasized?: boolean; readonly selectable?: boolean }) {
  return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text selectable={selectable} style={[styles.metaValue, emphasized && styles.metaValueEmphasized]}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  authorityCard: { borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info, padding: spacing.md, marginBottom: spacing.sm },
  authorityTitle: { ...typography.heading, color: colors.info },
  authorityBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  hero: { minHeight: 82, borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md, flexDirection: "row", alignItems: "center" },
  heroIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center", marginRight: spacing.sm },
  heroCopy: { flex: 1, minWidth: 0 },
  heroTitle: { ...typography.heading, color: colors.inverse },
  heroBody: { ...typography.small, color: colors.inverseMuted, marginTop: spacing.xxs },
  paymentBoundary: { borderRadius: radii.md, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.warning, padding: spacing.sm, marginTop: spacing.sm },
  paymentBoundaryTitle: { ...typography.label, color: colors.warning, fontWeight: "900" },
  paymentBoundaryBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  section: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, marginTop: spacing.sm, ...shadows.card },
  sectionTitle: { ...typography.heading, color: colors.ink, marginBottom: spacing.sm },
  product: { minHeight: 84, borderRadius: radii.md, backgroundColor: colors.softFill, padding: spacing.xs, flexDirection: "row", alignItems: "center", marginBottom: spacing.xs },
  productImage: { width: 62, height: 64, borderRadius: radii.sm, backgroundColor: colors.subduedFill },
  productPlaceholder: { width: 62, height: 64, borderRadius: radii.sm, backgroundColor: colors.subduedFill, alignItems: "center", justifyContent: "center" },
  productPlaceholderText: { ...typography.utility, color: colors.muted },
  productCopy: { flex: 1, minWidth: 0, marginLeft: spacing.sm },
  productTitle: { ...typography.small, color: colors.ink, fontWeight: "900" },
  productMeta: { ...typography.utility, color: colors.muted, marginTop: spacing.xxs },
  productPrice: { ...typography.small, color: colors.ink, fontWeight: "900", marginLeft: spacing.xs },
  metaRow: { minHeight: touchTargets.minimum, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  metaLabel: { ...typography.small, color: colors.muted },
  metaValue: { ...typography.small, color: colors.ink, fontWeight: "800", flex: 1, textAlign: "right" },
  metaValueEmphasized: { ...typography.heading },
  emptyCopy: { ...typography.body, color: colors.muted, paddingVertical: spacing.sm },
  fulfillment: { paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  fulfillmentCopy: { flex: 1 },
  fulfillmentStore: { ...typography.label, color: colors.ink },
  fulfillmentMeta: { ...typography.small, color: colors.muted, marginTop: spacing.xxs },
  fulfillmentTracking: { ...typography.small, color: colors.info, marginTop: spacing.xs },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.sm },
  action: { flexGrow: 1, minWidth: 148, minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  actionText: { ...typography.label, color: colors.ink },
  actionDisabled: { backgroundColor: colors.subduedFill, borderColor: colors.line },
  actionDisabledText: { ...typography.label, color: colors.quiet },
  pressed: { opacity: 0.65 },
});
