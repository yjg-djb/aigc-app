import { useCallback, useEffect, useMemo, useState } from "react";
import { OrdersSkeleton } from "../../shared/ui/Skeleton.tsx";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { useMobileSession } from "../../platform/auth/MobileSessionProvider.tsx";
import { useLoginRedirect } from "../../platform/navigation/LoginRedirect.tsx";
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
import type { CommerceOrder, CommerceOrderFulfillment, CommerceOrderItem, CommerceOrderStatus } from "../../shared/commerce/commerceTypes.ts";
import { OrderReviewSheet } from "../orders/OrderReviewSheet.tsx";
import { colors, radii, shadows, spacing, touchTargets, typography } from "../../shared/theme/tokens.ts";
import { ConsumerSheet } from "../../shared/ui/ConsumerSheet.tsx";
import { DetailHeader } from "../../shared/ui/DetailHeader.tsx";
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
import { useToast } from "../../shared/ui/toastContext.ts";
import { copyPlainText } from "../../shared/platform/copyPlainText.ts";

const receiptCopy = consumerPages.orders.receipt;
const cancelCopy = consumerPages.orders.cancel;

const heroStatusTitles: Readonly<Record<CommerceOrderStatus, string>> = {
  pending_payment: "等待付款",
  paid: "等待商家发货",
  processing: "商家制作中",
  shipped: "商家已发货",
  completed: "交易完成",
  cancelled: "交易已关闭",
  refunded: "已退款",
};

function formatCountdownShort(paymentDueAt: string | null, nowMs: number): string | null {
  if (!paymentDueAt) return null;
  const dueMs = Date.parse(paymentDueAt);
  if (!Number.isFinite(dueMs)) return null;
  const remainingSec = Math.floor((dueMs - nowMs) / 1000);
  if (remainingSec <= 0 || remainingSec >= 24 * 3600) return null;
  const hours = Math.floor(remainingSec / 3600);
  const mins = Math.floor((remainingSec % 3600) / 60);
  const secs = remainingSec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

function resolveOrderMilestoneMeta(order: CommerceOrder): { readonly label: string; readonly value: string } | null {
  if (order.status === "refunded" && order.refundedAt) {
    return { label: "退款时间", value: formatCommerceDate(order.refundedAt) };
  }
  if (order.status === "completed" && order.completedAt) {
    return { label: "完成时间", value: formatCommerceDate(order.completedAt) };
  }
  if (order.status === "shipped" && order.shippedAt) {
    return { label: "发货时间", value: formatCommerceDate(order.shippedAt) };
  }
  if ((order.status === "paid" || order.status === "processing") && order.paidAt) {
    return { label: "付款时间", value: formatCommerceDate(order.paidAt) };
  }
  if (order.status === "cancelled") {
    const closedAt = order.cancelledAt || order.expiredAt || order.updatedAt;
    if (closedAt) return { label: "关闭时间", value: formatCommerceDate(closedAt) };
  }
  return null;
}

const copyHitSlop = { top: 8, bottom: 8, left: 6, right: 8 } as const;

type Props = {
  readonly orderId: string;
  readonly onAfterSales: () => void;
  readonly onContact?: () => void;
  readonly onBack: () => void;
};

export function OrderDetailScreen({ orderId, onAfterSales, onContact, onBack }: Props) {
  const session = useMobileSession();
  const order = useCommerceOrder(orderId);
  const requestLogin = useLoginRedirect();
  const authenticate = requestLogin ?? (session.status === "unverified" ? session.verify : session.signIn);

  const headerRight = order.state.status === "content" ? (
    <View style={styles.headerActions}>
      {onContact ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="联系商家"
          hitSlop={touchTargets.compactIconHitSlop}
          onPress={onContact}
          style={({ pressed }) => [styles.headerActionBtn, pressed && styles.pressed]}
        >
          <OutlineIcon name="messageSquare" size={20} color={colors.secondaryInk} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="刷新订单"
        hitSlop={touchTargets.compactIconHitSlop}
        onPress={order.retry}
        style={({ pressed }) => [styles.headerActionBtn, pressed && styles.pressed]}
      >
        <OutlineIcon name="repeat" size={20} color={colors.secondaryInk} />
      </Pressable>
    </View>
  ) : undefined;

  return (
    <View style={styles.screen}>
      <DetailHeader backLabel="我的订单" title="订单详情" onBack={onBack} right={headerRight} />
      {order.state.status === "content" ? (
        <OrderDetailContent
          order={order.state.data}
          onAfterSales={onAfterSales}
          onRefresh={order.retry}
        />
      ) : order.state.status === "loading"
        ? <OrdersSkeleton label="正在读取订单" count={1} style={{ padding: spacing.md }} />
        : order.state.status === "authentication-required"
          ? <CommerceReadStateView title="需要重新登录" body={order.state.message} failure={order.state} actionLabel={session.status === "unverified" ? "重新验证" : "重新登录"} onAction={() => void authenticate()} />
          : order.state.status === "offline"
            ? <CommerceReadStateView title="当前网络不可用" body={order.state.message} failure={order.state} actionLabel="重新读取" onAction={order.retry} />
            : order.state.status === "error"
              ? <CommerceReadStateView title="订单详情读取失败" body={order.state.message} failure={order.state} actionLabel={order.state.retryable ? "重新读取" : "返回订单"} onAction={order.state.retryable ? order.retry : onBack} />
              : <CommerceReadStateView title="订单不存在" body="订单服务没有返回可访问的订单。" actionLabel="重新检查" onAction={order.retry} />}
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
  const shippedFulfillments = order.fulfillments.filter(f => f.status === "shipped");
  const firstShippedFulfillment = shippedFulfillments[0] ?? null;
  const [receiptTarget, setReceiptTarget] = useState<CommerceOrderFulfillment | null>(null);
  const confirmed = useCallback(() => { setReceiptTarget(null); onRefresh(); }, [onRefresh]);
  const receipt = useReceiptConfirmation(confirmed);
  const askReceipt = (fulfillment: CommerceOrderFulfillment) => setReceiptTarget(fulfillment);
  const canCancelUnpaid = order.status === "pending_payment" && order.paymentStatus === "unpaid";
  const canPay = order.status === "pending_payment" || order.paymentStatus === "failed";
  const [paySheetOpen, setPaySheetOpen] = useState(false);
  const [cancelSheetOpen, setCancelSheetOpen] = useState(false);
  const toast = useToast();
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

  const [nowMs, setNowMs] = useState(() => Date.now());
  const shouldTick = order.status === "pending_payment" && Boolean(order.paymentDueAt);
  useEffect(() => {
    if (!shouldTick) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [shouldTick]);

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

  const countdown = shouldTick ? formatCountdownShort(order.paymentDueAt, nowMs) : null;
  const heroSubtitle = order.status === "pending_payment" && countdown
    ? `剩 ${countdown} 自动关闭`
    : orderStatusHint(order);
  const unpaid = order.paymentStatus === "unpaid" || order.paymentStatus === "failed";
  const amountLabel = order.status === "pending_payment" ? "需付款" : unpaid ? "应付金额" : "实付款";
  const hasPaidPaymentMethod = order.status !== "pending_payment" && !unpaid;
  const milestoneMeta = resolveOrderMilestoneMeta(order);
  const groups = groupOrderItems(order);
  const showFulfillmentSection = shippedFulfillments.length > 0 || Boolean(trackingNumber);

  const handleCopyOrderNumber = useCallback(async () => {
    const copied = await copyPlainText(order.number);
    if (copied) toast.show("已复制订单编号", "success");
    else toast.show("请长按订单编号复制", "warn");
  }, [order.number, toast]);

  return (
    <View style={styles.screenBody}>
      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        <View style={styles.cardsContainer}>
          <View testID="order-detail-hero-card" style={styles.heroCard}>
            <View style={styles.heroRow}>
              <View style={styles.heroLeft}>
                <Text style={styles.heroTitle}>{heroStatusTitles[order.status]}</Text>
                <Text style={[styles.heroSub, order.status === "pending_payment" && styles.heroSubAmber]}>
                  {heroSubtitle}
                </Text>
              </View>
              <View style={styles.heroRight}>
                <Text style={styles.heroAmountLabel}>{amountLabel}</Text>
                <Text style={styles.heroAmountValue}>{formatCommerceMoney(order.total, order.currency)}</Text>
              </View>
            </View>
          </View>
          {(order.address || showFulfillmentSection) ? (
            <View style={styles.card}>
              {showFulfillmentSection ? (
                <View style={order.address ? styles.logisticsDivider : undefined}>
                  {order.fulfillments.map((fulfillment) => (
                    <FulfillmentRow
                      fulfillment={fulfillment}
                      key={fulfillment.id}
                      receipt={receipt.state}
                      receiptAvailable={receipt.available}
                      onConfirmReceipt={() => askReceipt(fulfillment)}
                    />
                  ))}
                  {trackingNumber ? (
                    <View style={styles.trackingRow}>
                      <OutlineIcon name="truck" size={16} color={colors.secondaryInk} />
                      <Text selectable style={styles.trackingText}>
                        {trackingCarrier ?? "物流"} {trackingNumber}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              {order.address ? (
                <View style={styles.addressRow}>
                  <View style={styles.addressPin}>
                    <OutlineIcon name="mapPin" size={16} color={colors.secondaryInk} />
                  </View>
                  <View style={styles.addressCopy}>
                    <View style={styles.addressNameRow}>
                      <Text style={styles.addressRecipient}>{order.address.recipient}</Text>
                      <Text style={styles.addressPhone}>{maskPhone(order.address.phone)}</Text>
                    </View>
                    <Text style={styles.addressDetail}>
                      {`${order.address.province}${order.address.city}${order.address.district}${order.address.detail}`}
                    </Text>
                  </View>
                </View>
              ) : null}
            </View>
          ) : null}

          <View style={styles.card}>
            {groups.map(group => (
              <View key={group.key}>
                <View style={styles.storeHeader}>
                  <View style={styles.storeLeft}>
                    <OutlineIcon name="store" size={16} color={colors.ink} />
                    <Text numberOfLines={1} style={styles.storeName}>{group.storeName}</Text>
                  </View>
                  <Text style={[styles.storeStatus, group.status === "pending_payment" && styles.storeStatusAmber]}>
                    {commerceOrderStatusLabel[group.status]}
                  </Text>
                </View>

                <View style={styles.itemsList}>
                  {group.items.map((item) => (
                    <OrderItemRow
                      currency={order.currency}
                      item={item}
                      key={item.id}
                      pendingReview={pendingByItemId.get(item.id) ?? null}
                      onReview={setReviewTarget}
                    />
                  ))}
                </View>
              </View>
            ))}

            {reviewStateForOrder?.status === "error" ? (
              <View accessibilityRole="alert" style={styles.reviewErrorBox}>
                <Text style={styles.receiptFailureBody}>待评价状态读取失败，无法确认该订单可评价商品。</Text>
                <Pressable accessibilityRole="button" onPress={() => setReviewReload(value => value + 1)} style={({ pressed }) => [styles.retryReviewBtn, pressed && styles.pressed]}>
                  <Text style={styles.retryReviewText}>重试读取评价状态</Text>
                </Pressable>
              </View>
            ) : null}

            <View style={styles.priceSummary}>
              <PriceRow label="商品总价" value={formatCommerceMoney(order.subtotal, order.currency)} />
              <PriceRow label="运费" value={order.shippingFee > 0 ? formatCommerceMoney(order.shippingFee, order.currency) : "包邮"} />
              {order.discount > 0 ? <PriceRow label="优惠" value={`-${formatCommerceMoney(order.discount, order.currency)}`} /> : null}
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>{amountLabel}</Text>
                <Text style={styles.totalValue}>{formatCommerceMoney(order.total, order.currency)}</Text>
              </View>
            </View>
          </View>

          <View style={styles.card}>
            <View style={styles.metaRow}>
              <Text style={styles.metaLabel}>订单编号</Text>
              <View style={styles.metaOrderNumberRow}>
                <Text selectable numberOfLines={1} style={styles.metaOrderNumber}>{order.number}</Text>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="复制订单编号"
                  hitSlop={copyHitSlop}
                  onPress={() => void handleCopyOrderNumber()}
                  style={({ pressed }) => [styles.copyPill, pressed && styles.pressed]}
                >
                  <Text style={styles.copyPillText}>复制</Text>
                </Pressable>
              </View>
            </View>
            <MetaRow label="下单时间" value={formatCommerceDate(order.createdAt)} />
            {hasPaidPaymentMethod ? <MetaRow label="支付方式" value="支付宝" /> : null}
            {milestoneMeta ? <MetaRow label={milestoneMeta.label} value={milestoneMeta.value} /> : null}
          </View>
        </View>
      </ScrollView>

      {(canCancelUnpaid || afterSaleAvailable(order) || canPay || Boolean(firstShippedFulfillment) || pendingReviews.length > 0) ? (
        <View testID="order-detail-footer" style={styles.footer}>
          {canCancelUnpaid ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !orderCancel.available }}
              disabled={!orderCancel.available}
              onPress={() => { orderCancel.reset(); setCancelSheetOpen(true); }}
              style={({ pressed }) => [styles.footerOutlineBtn, !orderCancel.available && styles.receiptButtonDisabled, pressed && styles.pressed]}
            >
              <Text numberOfLines={1} style={styles.footerOutlineText}>{cancelCopy.action}</Text>
            </Pressable>
          ) : null}
          {afterSaleAvailable(order) ? (
            <Pressable accessibilityRole="button" onPress={onAfterSales} style={({ pressed }) => [styles.footerOutlineBtn, pressed && styles.pressed]}>
              <Text numberOfLines={1} style={styles.footerOutlineText}>
                {order.status === "refunded" || order.paymentStatus === "refunded" ? "查看售后" : "申请售后"}
              </Text>
            </Pressable>
          ) : null}
          {canPay ? (
            <Pressable accessibilityRole="button" onPress={() => setPaySheetOpen(true)} style={({ pressed }) => [styles.footerPrimaryBtn, pressed && styles.pressed]}>
              <Text numberOfLines={1} style={styles.footerPrimaryText}>去支付</Text>
            </Pressable>
          ) : null}
          {firstShippedFulfillment ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: receipt.state.status === "confirming" || !receipt.available }}
              disabled={receipt.state.status === "confirming" || !receipt.available}
              onPress={() => askReceipt(firstShippedFulfillment)}
              style={({ pressed }) => [styles.footerPrimaryBtn, (receipt.state.status === "confirming" || !receipt.available) && styles.receiptButtonDisabled, pressed && styles.pressed]}
            >
              <Text numberOfLines={1} style={styles.footerPrimaryText}>{receiptCopy.action}</Text>
            </Pressable>
          ) : null}
          {pendingReviews.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => pendingReviews.length === 1 ? setReviewTarget(pendingReviews[0]!) : setReviewPickerOpen(true)}
              style={({ pressed }) => [styles.footerPrimaryBtn, pressed && styles.pressed]}
            >
              <Text numberOfLines={1} style={styles.footerPrimaryText}>
                {pendingReviews.length > 1 ? `去评价 (${pendingReviews.length})` : "去评价"}
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <ConsumerSheet fit visible={paySheetOpen && canPay} onClose={() => setPaySheetOpen(false)} title="订单支付">
        <View style={styles.paySheetBody}>
          <View style={styles.paySheetSummary}>
            <Text style={styles.paySheetAmount}>{formatCommerceMoney(order.total, order.currency)}</Text>
            {countdown ? (
              <View style={styles.paySheetCountdownPill}>
                <Text style={styles.paySheetCountdownText}>剩 {countdown} 自动关闭</Text>
              </View>
            ) : null}
          </View>
          <OrderPaymentStatusCard
            compact
            order={order}
            onRefreshOrder={() => {
              setPaySheetOpen(false);
              onRefresh();
            }}
          />
        </View>
      </ConsumerSheet>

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
            <Text style={styles.cancelDismissText}>{cancelCopy.dismiss}</Text>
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
    </View>
  );
}

function groupOrderItems(order: CommerceOrder) {
  if (order.fulfillments.length <= 1) {
    return [{ key: "order", storeName: order.fulfillments[0]?.storeName ?? "具象定制工坊", status: order.status, items: order.items }];
  }
  const groups = new Map<string, { key: string; storeName: string; status: CommerceOrderStatus; items: CommerceOrderItem[] }>();
  for (const item of order.items) {
    const storeMatches = order.fulfillments.filter(f => f.storeId === item.storeId);
    const fulfillment = order.fulfillments.find(f => f.id === item.fulfillmentId)
      ?? (storeMatches.length === 1 ? storeMatches[0] : undefined);
    const key = fulfillment?.id ?? "unassigned";
    const group = groups.get(key) ?? { key, storeName: fulfillment?.storeName || "商品明细", status: fulfillment?.status ?? order.status, items: [] };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function OrderItemRow({ currency, item, pendingReview, onReview }: {
  readonly currency: string;
  readonly item: CommerceOrderItem;
  readonly pendingReview?: PendingOrderReviewItem | null;
  readonly onReview?: (target: PendingOrderReviewItem) => void;
}) {
  const specLabel = item.variantName ?? (item.sku ? `SKU ${item.sku}` : null);
  return (
    <View style={styles.product}>
      {item.productImage ? (
        <RemoteImage uri={item.productImage} label={item.productName} usage="thumbnail" resizeMode="cover" style={styles.productImage} />
      ) : (
        <View style={styles.productPlaceholder}><OutlineIcon name="package" size={24} color={colors.muted} /></View>
      )}
      <View style={styles.productCopy}>
        <Text numberOfLines={2} style={styles.productTitle}>{item.productName}</Text>
        {specLabel ? (
          <View style={styles.specPill}>
            <Text numberOfLines={1} style={styles.specPillText}>{specLabel}</Text>
          </View>
        ) : null}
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
      <View style={styles.productRight}>
        <Text style={styles.productPrice}>{formatCommerceMoney(item.lineTotal, currency)}</Text>
        <Text style={styles.productQty}>× {item.quantity}</Text>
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
      <View style={styles.fulfillmentCopy}>
        <Text style={styles.fulfillmentStore}>{fulfillment.storeName}</Text>
        <Text style={styles.fulfillmentMeta}>状态：{commerceOrderStatusLabel[fulfillment.status]} · 更新于 {formatCommerceDate(fulfillment.updatedAt)}</Text>
      </View>
      {fulfillment.trackingNumber ? <Text selectable style={styles.fulfillmentTracking}>{fulfillment.trackingCarrier ?? "物流"} {fulfillment.trackingNumber}</Text> : null}
      {fulfillment.status === "shipped" ? (
        <View style={styles.receipt}>
          {mine && receipt.status === "failed" ? (
            <View accessibilityRole="alert" style={styles.receiptFailure}>
              <Text style={styles.receiptFailureTitle}>{receiptCopy.failed}</Text>
              <Text style={styles.receiptFailureBody}>{receipt.message}</Text>
              {receipt.traceId ? <ProblemReference traceId={receipt.traceId} style={styles.receiptFailureBody} /> : null}
            </View>
          ) : null}
          <Pressable
            accessibilityLabel={`${receiptCopy.action}，${fulfillment.storeName}`}
            accessibilityRole="button"
            accessibilityState={{ busy: mine && confirming, disabled: confirming || !receiptAvailable }}
            disabled={confirming || !receiptAvailable}
            onPress={onConfirmReceipt}
            style={({ pressed }) => [styles.receiptButton, (confirming || !receiptAvailable) && styles.receiptButtonDisabled, pressed && styles.pressed]}
          >
            <Text style={styles.receiptButtonText}>
              {mine && confirming ? receiptCopy.busy : mine && receipt.status === "failed" ? receiptCopy.retry : receiptCopy.action}
            </Text>
          </Pressable>
          <Text style={styles.receiptHint}>{receiptCopy.hint}</Text>
        </View>
      ) : null}
    </View>
  );
}

function PriceRow({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <View style={styles.priceRow}>
      <Text style={styles.priceLabel}>{label}</Text>
      <Text style={styles.priceValue}>{value}</Text>
    </View>
  );
}

function MetaRow({ label, value, selectable = false }: { readonly label: string; readonly value: string; readonly selectable?: boolean }) {
  return (
    <View style={styles.metaRow}>
      <Text style={styles.metaLabel}>{label}</Text>
      <Text selectable={selectable} style={styles.metaValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.canvas },
  screenBody: { flex: 1, minHeight: 0 },
  scrollContent: { paddingBottom: spacing.xxl },
  cardsContainer: { paddingHorizontal: spacing.md, paddingTop: spacing.sm + 2, gap: spacing.sm + 2 },
  heroCard: { borderRadius: radii.lg, backgroundColor: "#141824", padding: spacing.md, ...shadows.card },
  heroRow: { flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", gap: spacing.md },
  heroLeft: { flex: 1, minWidth: 0, gap: 6 },
  heroTitle: { fontSize: 20, lineHeight: 26, fontWeight: "800", color: colors.inverse },
  heroSub: { ...typography.small, color: colors.inverseMuted },
  heroSubAmber: { color: "#FCD34D", fontWeight: "600" },
  heroRight: { alignItems: "flex-end", gap: 2, flexShrink: 0 },
  heroAmountLabel: { ...typography.caption, color: colors.inverseMuted },
  heroAmountValue: { fontSize: 20, lineHeight: 26, fontWeight: "800", color: colors.inverse },
  card: { borderRadius: radii.lg, backgroundColor: colors.surface, padding: spacing.md, ...shadows.card },
  logisticsDivider: { paddingBottom: spacing.sm, marginBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  trackingRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs, marginTop: spacing.xs },
  trackingText: { ...typography.small, color: colors.info, fontWeight: "600", flex: 1 },
  addressRow: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  addressPin: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.raisedSurface, alignItems: "center", justifyContent: "center", marginTop: 2 },
  addressCopy: { flex: 1, minWidth: 0, gap: 4 },
  addressNameRow: { flexDirection: "row", alignItems: "center", gap: spacing.xs + 2, flexWrap: "wrap" },
  addressRecipient: { ...typography.label, color: colors.ink, fontWeight: "800" },
  addressPhone: { ...typography.small, color: colors.muted },
  addressDetail: { ...typography.small, color: colors.secondaryInk, lineHeight: 19 },
  storeHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm, paddingBottom: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  storeLeft: { flexDirection: "row", alignItems: "center", gap: spacing.xs, flex: 1, minWidth: 0 },
  storeName: { ...typography.label, color: colors.ink, fontWeight: "800", flexShrink: 1 },
  storeStatus: { ...typography.caption, color: colors.muted, fontWeight: "700" },
  storeStatusAmber: { color: "#D97706" },
  itemsList: { gap: spacing.sm, paddingVertical: spacing.sm },
  product: { flexDirection: "row", alignItems: "flex-start", gap: spacing.sm },
  productImage: { width: 74, height: 74, borderRadius: radii.md, backgroundColor: colors.softFill },
  productPlaceholder: { width: 74, height: 74, borderRadius: radii.md, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center" },
  productCopy: { flex: 1, minWidth: 0, gap: 6 },
  productTitle: { ...typography.body, fontSize: 14, lineHeight: 20, color: colors.ink, fontWeight: "700" },
  specPill: { alignSelf: "flex-start", paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.raisedSurface },
  specPillText: { ...typography.caption, color: colors.muted },
  productMeta: { ...typography.utility, color: colors.muted },
  productRight: { alignItems: "flex-end", gap: 4, flexShrink: 0 },
  productPrice: { ...typography.label, color: colors.ink, fontWeight: "800" },
  productQty: { ...typography.caption, color: colors.muted },
  inlineReviewBtn: { alignSelf: "flex-start", minHeight: 28, paddingHorizontal: 10, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.ink, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface },
  inlineReviewText: { ...typography.caption, color: colors.ink, fontWeight: "700" },
  reviewErrorBox: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm, marginVertical: spacing.xs, gap: spacing.xs },
  retryReviewBtn: { alignSelf: "flex-start", minHeight: 34, paddingHorizontal: 12, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center" },
  retryReviewText: { ...typography.caption, color: colors.inverse, fontWeight: "700" },
  priceSummary: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line, paddingTop: spacing.sm, gap: spacing.xs + 2 },
  priceRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  priceLabel: { ...typography.small, color: colors.muted },
  priceValue: { ...typography.small, color: colors.ink, fontWeight: "600" },
  totalRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md, paddingTop: spacing.xs, marginTop: 2, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  totalLabel: { ...typography.label, color: colors.ink, fontWeight: "700" },
  totalValue: { ...typography.heading, fontSize: 17, color: colors.ink, fontWeight: "900" },
  metaRow: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md },
  metaLabel: { ...typography.small, color: colors.muted },
  metaValue: { ...typography.small, color: colors.ink, fontWeight: "600", flex: 1, textAlign: "right" },
  metaOrderNumberRow: { flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: spacing.xs },
  metaOrderNumber: { ...typography.small, color: colors.ink, fontWeight: "600", flexShrink: 1, textAlign: "right" },
  copyPill: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: colors.raisedSurface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  copyPillText: { fontSize: 11, lineHeight: 16, fontWeight: "600", color: colors.secondaryInk },
  fulfillment: { paddingVertical: spacing.xs },
  fulfillmentCopy: { flex: 1 },
  fulfillmentStore: { ...typography.label, color: colors.ink },
  fulfillmentMeta: { ...typography.small, color: colors.muted, marginTop: 2 },
  fulfillmentTracking: { ...typography.small, color: colors.info, marginTop: spacing.xs },
  receipt: { marginTop: spacing.sm, gap: spacing.xs },
  receiptButton: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  receiptButtonDisabled: { opacity: 0.55 },
  receiptButtonText: { ...typography.label, color: colors.inverse, fontWeight: "800" },
  receiptHint: { ...typography.caption, color: colors.muted },
  receiptFailure: { borderRadius: radii.md, backgroundColor: colors.roseSoft, padding: spacing.sm },
  receiptFailureTitle: { ...typography.label, color: colors.rose, fontWeight: "800" },
  receiptFailureBody: { ...typography.small, color: colors.secondaryInk, marginTop: spacing.xxs },
  headerActions: { flexDirection: "row", alignItems: "center", gap: 4, paddingRight: 4, flexShrink: 0 },
  headerActionBtn: { width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center" },
  footer: { flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: spacing.xs + 2, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  footerOutlineBtn: { minHeight: 38, paddingHorizontal: 14, borderRadius: radii.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.strongLine, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  footerOutlineText: { ...typography.small, color: colors.ink, fontWeight: "700" },
  footerPrimaryBtn: { minHeight: 38, paddingHorizontal: 18, borderRadius: radii.pill, backgroundColor: colors.ink, alignItems: "center", justifyContent: "center", flexShrink: 0 },
  footerPrimaryText: { ...typography.small, color: colors.inverse, fontWeight: "800" },
  paySheetBody: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, paddingBottom: spacing.lg, gap: spacing.md },
  paySheetSummary: { alignItems: "center", gap: spacing.xs, paddingVertical: spacing.xs },
  paySheetAmount: { fontSize: 32, lineHeight: 38, fontWeight: "900", color: colors.ink, letterSpacing: -0.4 },
  paySheetCountdownPill: { paddingHorizontal: 12, paddingVertical: 4, borderRadius: radii.pill, backgroundColor: "#FEF3C7" },
  paySheetCountdownText: { ...typography.caption, color: "#B45309", fontWeight: "700" },
  pickerContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.xs },
  pickerRow: { minHeight: touchTargets.minimum, borderRadius: radii.md, backgroundColor: colors.softFill, paddingHorizontal: spacing.sm, paddingVertical: spacing.sm, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  pickerCopy: { flex: 1, minWidth: 0, gap: 2 },
  cancelSheetContent: { paddingHorizontal: spacing.md, paddingBottom: spacing.lg, gap: spacing.sm },
  cancelSheetBody: { ...typography.body, color: colors.secondaryInk },
  cancelDismissBtn: { minHeight: touchTargets.minimum, borderRadius: radii.pill, backgroundColor: colors.softFill, alignItems: "center", justifyContent: "center", paddingHorizontal: spacing.md },
  cancelDismissText: { ...typography.label, color: colors.ink },
  pressed: { opacity: 0.65 },
});
