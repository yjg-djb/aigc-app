import { useCallback, useEffect, useMemo, useState } from "react";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useScreenRequestGate } from "../../platform/navigation/ScreenFocus.tsx";
import {
  commerceOrderStatusLabel,
  formatCommerceDate,
  formatCommerceMoney,
  maskPhone,
  orderStatusHint,
  afterSaleAvailable,
} from "../../shared/commerce/commercePresentation.ts";
import { resolveCommerceReadSession } from "../../shared/commerce/commerceReadSession.ts";
import { createOrderReviewsRepository, type PendingOrderReviewItem } from "../../shared/commerce/orderReviewsRepository.ts";
import { mobileApiConfiguration } from "../../shared/config/mobileRuntime.ts";
import type { CommerceOrder, CommerceOrderFulfillment, CommerceOrderItem } from "../../shared/commerce/commerceTypes.ts";
import { OrderReviewSheet } from "../orders/OrderReviewSheet.tsx";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
import { AppIcon } from "../../shared/ui/AppIcon.tsx";
import { OutlineIcon } from "../../shared/ui/OutlineIcon.tsx";
import { CommerceReadStateView } from "./CommerceReadStateView.tsx";
import { useCommerceOrder } from "./useCommerceReads.ts";
import { OrderPaymentStatusCard } from "./OrderPaymentStatusCard.tsx";
import { consumerPages } from "../../shared/messages/consumerPages.ts";
import { useReceiptConfirmation, type ReceiptConfirmationState } from "./useReceiptConfirmation.ts";
import { useOrderCancel } from "./useOrderCancel.ts";
import { ReceiptConfirmationSheet } from "./ReceiptConfirmationSheet.tsx";
import { RemoteImage } from "../../shared/ui/RemoteImage.tsx";
import { ProblemReference } from "../../shared/ui/ProblemReference.tsx";

const receiptCopy = consumerPages.orders.receipt;
const cancelCopy = consumerPages.orders.cancel;

type Props = {
  readonly orderId: string;
  readonly onAfterSales: () => void;
  readonly onContact?: () => void;
  readonly onBack: () => void;
};

export function OrderDetailScreen({ orderId, onAfterSales, onContact, onBack }: Props) {
  const session = useMobileSession();
  const order = useCommerceOrder(orderId);
  const authenticate = session.status === "unverified" ? session.verify : session.signIn;
  const subtitle = order.state.status === "content" ? order.state.data.number : undefined;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的订单" title="订单详情" subtitle={subtitle} onBack={onBack} />
      {order.state.status === "loading"
        ? <OrdersSkeleton label="正在读取订单" count={1} style={{ padding: spacing.md }} />
        : order.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要重新登录" body={order.state.message} failure={order.state} actionLabel={session.status === "unverified" ? "重新验证" : "重新登录"} onAction={() => void authenticate()} />
          : order.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={order.state.message} failure={order.state} actionLabel="重新读取" onAction={order.retry} />
            : order.state.status === "error"
              ? <CommerceReadStateView title="订单详情读取失败" body={order.state.message} failure={order.state} actionLabel={order.state.retryable ? "重新读取" : "返回订单"} onAction={order.state.retryable ? order.retry : onBack} />
              : order.state.status === "empty"
                ? <CommerceReadStateView title="订单不存在" body="订单服务没有返回可访问的订单。" actionLabel="重新检查" onAction={order.retry} />
                : <OrderDetailContent order={order.state.data} onAfterSales={onAfterSales} onContact={onContact} onRefresh={order.retry} />}
    </View>
  );
}

function OrderDetailContent({ order, onAfterSales, onContact, onRefresh }: {
  readonly order: CommerceOrder;
  readonly onAfterSales: () => void;
  readonly onContact?: () => void;
  readonly onRefresh: () => void;
}) {
  const latestTracking = order.fulfillments.find((fulfillment) => fulfillment.trackingNumber) ?? null;
  const trackingCarrier = latestTracking?.trackingCarrier ?? order.trackingCarrier;
  const trackingNumber = latestTracking?.trackingNumber ?? order.trackingNumber;
  const [receiptTarget, setReceiptTarget] = useState<CommerceOrderFulfillment | null>(null);
  const confirmed = useCallback(() => { setReceiptTarget(null); onRefresh(); }, [onRefresh]);
  const receipt = useReceiptConfirmation(confirmed);
  const askReceipt = (fulfillment: CommerceOrderFulfillment) => setReceiptTarget(fulfillment);
  const canCancelUnpaid = order.status === "pending_payment" && order.paymentStatus === "unpaid";
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const cancelled = useCallback(() => { setCancelSheetOpen(false); onRefresh(); }, [onRefresh]);
  const orderCancel = useOrderCancel(cancelled);
  const session = useMobileSession();
  const binding = resolveCommerceReadSession(session).binding;
  const { active: gateActive, client: gateClient, isActive: gateIsActive, revision: gateRevision } = useScreenRequestGate(Boolean(binding && order.status === "completed"));
  const [pendingState, setPendingState] = useState<{
    readonly orderId: string;
    readonly status: "loading" | "ready" | "error";
    readonly items: readonly PendingOrderReviewItem[];
  }>({ orderId: "", status: "loading", items: [] });
  const [reviewPickerOpen, setReviewPickerOpen] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<PendingOrderReviewItem | null>(null);
  const [reviewReload, setReviewReload] = useState(0);

  useEffect(() => {
    if (!binding || !gateActive || order.status !== "completed") return;
    let live = true;
    const repo = createOrderReviewsRepository(gateClient, {
      publicAssetOrigin: mobileApiConfiguration.status === "configured" ? new URL(mobileApiConfiguration.baseUrl).origin : undefined,
    });
    void (async () => {
      try {
        const collected: PendingOrderReviewItem[] = [];
        const seen = new Set<string>();
        let cursor: string | null = null;
        for (let pageIndex = 0; pageIndex < 10; pageIndex += 1) {
          const page = await repo.listPending({ orderId: order.id, cursor, limit: 50 });
          if (!live || !gateIsActive()) return;
          for (const item of page.items) {
            if (seen.has(item.orderItemId)) continue;
            seen.add(item.orderItemId);
            collected.push(item);
          }
          if (!page.nextCursor || page.nextCursor === cursor) break;
          cursor = page.nextCursor;
        }
        if (live && gateIsActive()) setPendingState({ orderId: order.id, status: "ready", items: collected });
      } catch {
        if (live && gateIsActive()) setPendingState({ orderId: order.id, status: "error", items: [] });
      }
    })();
    return () => { live = false; };
  }, [binding, gateActive, gateClient, gateIsActive, gateRevision, order.id, order.status, reviewReload]);

  const reviewStateForOrder = order.status === "completed" && pendingState.orderId === order.id ? pendingState : null;
  const pendingReviews = useMemo(() => reviewStateForOrder?.status === "ready" ? reviewStateForOrder.items : [], [reviewStateForOrder]);
  const pendingByItemId = useMemo(() => new Map(pendingReviews.map(item => [item.orderItemId, item])), [pendingReviews]);

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>

      <View style={styles.hero}>
        <View style={styles.heroIcon}><AppIcon color={colors.inverse} name={order.status === "completed" ? "check" : "cart"} size={20} /></View>
        <View style={styles.heroCopy}><Text style={styles.heroTitle}>{commerceOrderStatusLabel[order.status]}</Text><Text style={styles.heroBody}>{orderStatusHint(order)}</Text></View>
      </View>

      <OrderPaymentStatusCard order={order} onRefreshOrder={onRefresh} />

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>商品明细</Text>
        {order.items.map((item) => (
          <OrderItemRow
            currency={order.currency}
            item={item}
            key={item.id}
            pendingReview={pendingByItemId.get(item.id) ?? null}
            onReview={setReviewTarget}
          />
        ))}
        {reviewStateForOrder?.status === "error" ? (
          <View accessibilityRole="alert" style={styles.reviewErrorBox}>
            <Text style={styles.receiptFailureBody}>待评价状态读取失败，无法确认该订单可评价商品。</Text>
            <Pressable accessibilityRole="button" onPress={() => setReviewReload(value => value + 1)} style={({ pressed }) => [styles.retryReviewBtn, pressed && styles.pressed]}>
              <Text style={styles.retryReviewText}>重试读取评价状态</Text>
            </Pressable>
          </View>
        ) : null}
        <MetaRow label="商品金额" value={formatCommerceMoney(order.subtotal, order.currency)} />
        <MetaRow label="运费" value={order.shippingFee > 0 ? formatCommerceMoney(order.shippingFee, order.currency) : "包邮"} />
        {order.discount > 0 ? <MetaRow label="优惠" value={`-${formatCommerceMoney(order.discount, order.currency)}`} /> : null}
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
          <MetaRow label="收货人" value={`${order.address.recipient}  ${maskPhone(order.address.phone)}`} />
          <MetaRow label="收货地址" value={`${order.address.province}${order.address.city}${order.address.district}${order.address.detail}`} />
        </View>
      ) : null}

      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.sectionTitle}>配送与物流</Text>
        {order.fulfillments.length ? order.fulfillments.map((fulfillment) => <FulfillmentRow fulfillment={fulfillment} key={fulfillment.id} receipt={receipt.state} receiptAvailable={receipt.available} onConfirmReceipt={() => askReceipt(fulfillment)} />) : <Text style={styles.emptyCopy}>暂未发货</Text>}
        {trackingNumber ? <>
          <MetaRow label="承运方" value={trackingCarrier ?? "物流"} />
          <MetaRow label="物流单号" value={trackingNumber} selectable />
        </> : null}
      </View>

      <View style={styles.actions}>
        <Pressable accessibilityRole="button" onPress={onRefresh} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>刷新订单</Text></Pressable>
        {onContact ? <Pressable accessibilityRole="button" onPress={onContact} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>联系商家</Text></Pressable> : null}
        {canCancelUnpaid ? (
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !orderCancel.available }}
            disabled={!orderCancel.available}
            onPress={() => { orderCancel.reset(); setCancelSheetOpen(true); }}
            style={({ pressed }) => [styles.action, !orderCancel.available && styles.receiptButtonDisabled, pressed && styles.pressed]}
          >
            <Text style={styles.actionText}>{cancelCopy.action}</Text>
          </Pressable>
        ) : null}
        {afterSaleAvailable(order) ? <Pressable accessibilityRole="button" onPress={onAfterSales} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={styles.actionText}>{order.status === "refunded" || order.paymentStatus === "refunded" ? "查看售后" : "申请售后"}</Text></Pressable> : null}
        {pendingReviews.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => pendingReviews.length === 1 ? setReviewTarget(pendingReviews[0]!) : setReviewPickerOpen(true)}
            style={({ pressed }) => [styles.action, styles.actionPrimary, pressed && styles.pressed]}
          >
            <Text style={[styles.actionText, styles.actionPrimaryText]}>
              {pendingReviews.length > 1 ? `去评价 (${pendingReviews.length})` : "去评价"}
            </Text>
          </Pressable>
        ) : null}
      </View>
      <ReceiptConfirmationSheet target={receiptTarget} state={receipt.state} onConfirm={id => void receipt.confirm(id)} onClose={() => setReceiptTarget(null)} />
      <ConsumerSheet
        fit
        visible={cancelSheetOpen && canCancelUnpaid}
        onClose={() => { if (orderCancel.state.status !== "cancelling") setCancelSheetOpen(false); }}
        title={cancelCopy.dialogTitle}
      >
        <View style={styles.cancelSheetContent}>
          <Text style={styles.cancelSheetBody}>{cancelCopy.dialogBody}</Text>
          {orderCancel.state.status === "failed" && orderCancel.state.orderId === order.id ? (
            <View accessibilityRole="alert" style={styles.receiptFailure}>
              <Text style={styles.receiptFailureTitle}>{cancelCopy.failed}</Text>
              <Text style={styles.receiptFailureBody}>{orderCancel.state.message}</Text>
              {orderCancel.state.traceId ? <ProblemReference traceId={orderCancel.state.traceId} style={styles.receiptFailureBody} /> : null}
            </View>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ busy: orderCancel.state.status === "cancelling", disabled: orderCancel.state.status === "cancelling" }}
            disabled={orderCancel.state.status === "cancelling"}
            onPress={() => void orderCancel.cancel(order.id)}
            style={({ pressed }) => [styles.receiptButton, orderCancel.state.status === "cancelling" && styles.receiptButtonDisabled, pressed && styles.pressed]}
          >
            <Text style={styles.receiptButtonText}>
              {orderCancel.state.status === "cancelling"
                ? cancelCopy.busy
                : orderCancel.state.status === "failed" && orderCancel.state.orderId === order.id
                  ? cancelCopy.retry
                  : cancelCopy.confirm}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: orderCancel.state.status === "cancelling" }}
            disabled={orderCancel.state.status === "cancelling"}
            onPress={() => setCancelSheetOpen(false)}
            style={({ pressed }) => [styles.cancelDismissBtn, orderCancel.state.status === "cancelling" && styles.receiptButtonDisabled, pressed && styles.pressed]}
          >
            <Text style={styles.actionText}>{cancelCopy.dismiss}</Text>
          </Pressable>
        </View>
      </ConsumerSheet>
      <ConsumerSheet fit visible={reviewPickerOpen} onClose={() => setReviewPickerOpen(false)} title="选择待评价商品">
        <ScrollView contentContainerStyle={styles.pickerContent} showsVerticalScrollIndicator={false}>
          {pendingReviews.map(item => (
            <Pressable
              key={item.orderItemId}
              accessibilityRole="button"
              accessibilityLabel={`评价 ${item.productName}`}
              onPress={() => { setReviewPickerOpen(false); setReviewTarget(item); }}
              style={({ pressed }) => [styles.pickerRow, pressed && styles.pressed]}
            >
              <View style={styles.pickerCopy}>
                <Text numberOfLines={2} style={styles.productTitle}>{item.productName}</Text>
                <Text numberOfLines={1} style={styles.productMeta}>
                  {item.variantName ? `${item.variantName} · ` : ""}数量 {item.quantity} · {formatCommerceMoney(item.lineTotal, item.currency)}
                </Text>
              </View>
              <Text style={styles.inlineReviewText}>去评价 ›</Text>
            </Pressable>
          ))}
        </ScrollView>
      </ConsumerSheet>
      <OrderReviewSheet target={reviewTarget} onClose={() => setReviewTarget(null)} onSubmitted={() => { setReviewTarget(null); setReviewReload(value => value + 1); }} />
    </ScrollView>
  );
}

function OrderItemRow({ currency, item, pendingReview, onReview }: {
  readonly currency: string;
  readonly item: CommerceOrderItem;
  readonly pendingReview?: PendingOrderReviewItem | null;
  readonly onReview?: (target: PendingOrderReviewItem) => void;
}) {
  return (
    <View style={styles.product}>
      {item.productImage ? <RemoteImage uri={item.productImage} label={item.productName} usage="thumbnail" resizeMode="cover" style={styles.productImage} /> : <View style={styles.productPlaceholder}><OutlineIcon name="package" size={22} color={colors.muted} /></View>}
      <View style={styles.productCopy}>
        <Text numberOfLines={2} style={styles.productTitle}>{item.productName}</Text>
        <Text style={styles.productMeta}>{item.variantName ? `${item.variantName} · ` : item.sku ? `SKU ${item.sku} · ` : ""}数量 {item.quantity}</Text>
        <Text style={styles.productMeta}>{formatCommerceMoney(item.unitPrice, currency)} × {item.quantity}</Text>
      </View>
      <View style={styles.productRight}>
        <Text style={styles.productPrice}>{formatCommerceMoney(item.lineTotal, currency)}</Text>
        {pendingReview && onReview ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`评价${item.productName}`}
            onPress={() => onReview(pendingReview)}
            style={({ pressed }) => [styles.inlineReviewBtn, pressed && styles.pressed]}
          >
            <Text style={styles.inlineReviewText}>去评价</Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

function FulfillmentRow({ fulfillment, receipt, receiptAvailable, onConfirmReceipt }: {
  readonly fulfillment: CommerceOrderFulfillment; readonly receipt: ReceiptConfirmationState; readonly receiptAvailable: boolean; readonly onConfirmReceipt: () => void;
}) {
  const mine = receipt.status !== "idle" && receipt.fulfillmentId === fulfillment.id;
  const confirming = receipt.status === "confirming";
  return (
    <View style={styles.fulfillment}>
      <View style={styles.fulfillmentCopy}><Text style={styles.fulfillmentStore}>{fulfillment.storeName}</Text><Text style={styles.fulfillmentMeta}>状态：{commerceOrderStatusLabel[fulfillment.status]} · 更新于 {formatCommerceDate(fulfillment.updatedAt)}</Text></View>
      {fulfillment.trackingNumber ? <Text selectable style={styles.fulfillmentTracking}>{fulfillment.trackingCarrier ?? "物流"} {fulfillment.trackingNumber}</Text> : null}
      {fulfillment.status === "shipped" ? <View style={styles.receipt}>
        {mine && receipt.status === "failed" ? <View accessibilityRole="alert" style={styles.receiptFailure}><Text style={styles.receiptFailureTitle}>{receiptCopy.failed}</Text><Text style={styles.receiptFailureBody}>{receipt.message}</Text>{receipt.traceId ? <ProblemReference traceId={receipt.traceId} style={styles.receiptFailureBody} /> : null}</View> : null}
        <Pressable accessibilityLabel={`${receiptCopy.action}，${fulfillment.storeName}`} accessibilityRole="button" accessibilityState={{ busy: mine && confirming, disabled: confirming || !receiptAvailable }}
          disabled={confirming || !receiptAvailable} onPress={onConfirmReceipt} style={({ pressed }) => [styles.receiptButton, (confirming || !receiptAvailable) && styles.receiptButtonDisabled, pressed && styles.pressed]}>
          <Text style={styles.receiptButtonText}>{mine && confirming ? receiptCopy.busy : mine && receipt.status === "failed" ? receiptCopy.retry : receiptCopy.action}</Text>
        </Pressable>
        <Text style={styles.receiptHint}>{receiptCopy.hint}</Text>
      </View> : null}
    </View>
  );
}

function MetaRow({ label, value, emphasized = false, selectable = false }: { readonly label: string; readonly value: string; readonly emphasized?: boolean; readonly selectable?: boolean }) {
  return <View style={styles.metaRow}><Text style={styles.metaLabel}>{label}</Text><Text selectable={selectable} style={[styles.metaValue, emphasized && styles.metaValueEmphasized]}>{value}</Text></View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  content: { padding: spacing.md, paddingBottom: spacing.xxl },
  authorityCard: { borderRadius: radii.lg, backgroundColor: colors.infoSoft, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.info, padding: spacing.md, marginBottom: spacing.sm },
  authorityTitle: { ...typography.heading, color: colors.info },
  authorityBody: { ...typography.body, color: colors.secondaryInk, marginTop: spacing.xs },
  hero: { minHeight: 82, borderRadius: radii.lg, backgroundColor: colors.ink, padding: spacing.md, flexDirection: "row", alignItems: "center" },
  heroIcon: { width: 42, height: 42, borderRadius: 21, backgroundColor: colors.glass, alignItems: "center", justifyContent: "center", marginRight: spacing.sm },
  heroCopy: { flex: 1, minWidth: 0 },
  heroTitle: { ...typography.heading, color: colors.inverse },
  heroBody: { ...typography.small, color: colors.inverseMuted, marginTop: spacing.xxs },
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
  productRight: { alignItems: "flex-end", gap: spacing.xs, marginLeft: spacing.xs },
  inlineReviewBtn: { minHeight: 28, paddingHorizontal: 10, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.ink, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  inlineReviewText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  reviewErrorBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm, marginVertical: spacing.xs, gap: spacing.xs },
  retryReviewBtn: { alignSelf: "flex-start", minHeight: 34, paddingHorizontal: 12, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  retryReviewText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  pickerContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.xs },
  pickerRow: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  pickerCopy: { flex: 1, minWidth: 0, gap: 2 },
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
  receipt: { marginTop: spacing.sm, gap: spacing.xs },
  receiptButton: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  receiptButtonDisabled: { opacity: 0.58 },
  receiptButtonText: { ...typography.label, color: colors.inverse, fontWeight: "900" },
  receiptHint: { ...typography.small, color: colors.muted },
  receiptFailure: { borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, padding: spacing.sm },
  receiptFailureTitle: { ...typography.label, color: colors.ink, fontWeight: "900" },
  receiptFailureBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs, marginTop: spacing.sm },
  action: { flexGrow: 1, minWidth: 148, minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.sm },
  actionPrimary: { backgroundColor: colors.ink, borderColor: colors.ink },
  actionText: { ...typography.label, color: colors.ink },
  actionPrimaryText: { color: colors.inverse },
  cancelSheetContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm },
  cancelSheetBody: { ...typography.body, color: colors.secondaryInk },
  cancelDismissBtn: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  pressed: { opacity: 0.65 },
});
