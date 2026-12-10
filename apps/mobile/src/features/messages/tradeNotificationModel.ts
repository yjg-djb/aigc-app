import type { MessageInboxItem } from "../../shared/messages/messageCenterTypes.ts";

const TRADE_NOTIFICATION_TYPES = new Set([
  "order",
  "order_status",
  "store_fulfillment",
  "payment",
  "payment_succeeded",
  "payment_review",
  "refund",
  "after_sale",
]);

const SILENT_AFTER_SALE_STATUSES = new Set([
  "pending_merchant",
  "approved_pending_refund",
  "refund_processing",
  "return_in_transit",
  "inspecting_return",
  "replacement_pending",
  "pending_platform",
  "withdrawn",
]);

const ACTIONABLE_AFTER_SALE_STATUSES = new Set([
  "awaiting_consumer",
  "awaiting_consumer_return",
  "awaiting_return",
  "merchant_rejected",
  "rejected",
  "refund_failed",
  "return_rejected",
]);

export type TradeNotificationClass = "silent" | "actionable" | "outcome";
export type TradeBadgeTone = "action" | "info" | "success" | "muted";

export interface SanitizedTradeCopy {
  readonly title: string;
  readonly preview: string;
  readonly badge: string;
  readonly badgeTone: TradeBadgeTone;
}

export interface TradeMilestone {
  readonly id: string;
  readonly item: MessageInboxItem;
  readonly classification: Exclude<TradeNotificationClass, "silent">;
  readonly title: string;
  readonly preview: string;
  readonly badge: string;
  readonly badgeTone: TradeBadgeTone;
  readonly updatedAt: string;
  readonly unread: number;
  readonly openChat: boolean;
}

export interface TradeOrderGroup {
  readonly key: string;
  readonly orderId?: string;
  readonly orderNo?: string;
  readonly afterSaleId?: string;
  readonly latestAfterSaleId?: string;
  readonly requestNo?: string;
  readonly headerLabel: string;
  readonly latest: TradeMilestone;
  readonly milestones: readonly TradeMilestone[];
  readonly unreadCount: number;
  readonly unreadIds: readonly string[];
  readonly openChat: boolean;
  readonly actionLabel: string;
}

export interface TradeChannelSummary {
  readonly title: string;
  readonly preview: string;
  readonly updatedAt: string;
  readonly unread: number;
  readonly groupCount: number;
}

export interface PartitionedInbox {
  readonly tradeChannel: TradeChannelSummary | null;
  readonly tradeGroups: readonly TradeOrderGroup[];
  readonly nonTradeItems: readonly MessageInboxItem[];
}

export function isTradeNotification(item: MessageInboxItem): boolean {
  if (item.kind !== "notification") return false;
  if (item.role === "订单") return true;
  if (item.notificationType && TRADE_NOTIFICATION_TYPES.has(item.notificationType)) return true;
  return item.target?.kind === "order" || item.target?.kind === "after-sale";
}

function isMerchantAfterSaleReply(item: MessageInboxItem): boolean {
  if (item.tradeMeta?.afterSaleMessageId) return true;
  const type = item.notificationType ?? "";
  if (type === "after_sale" && /回复|沟通|留言/u.test(item.title)) return true;
  return /售后沟通|商家回复|新回复/u.test(item.title);
}

export function classifyTradeNotification(item: MessageInboxItem): TradeNotificationClass {
  const type = item.notificationType ?? "";
  const status = item.tradeMeta?.status ?? "";
  const reason = item.tradeMeta?.reason ?? "";
  const title = item.title.trim();
  const preview = item.preview.trim();

  if (type === "order" || type === "payment" || type === "payment_succeeded") return "silent";
  if (type === "order_status" && (reason === "buyer_cancelled" || (status === "cancelled" && /买家主动取消|主动取消未支付/u.test(preview)))) {
    return "silent";
  }
  if (type === "store_fulfillment") {
    if (status === "processing" || reason === "buyer_confirmed") return "silent";
    if (!status && /开始处理|商家已接单|确认收货/u.test(title) && !/自动确认收货|即将自动确认收货|发货|签收|送达/u.test(title)) {
      return "silent";
    }
  }
  if (type === "after_sale" && !isMerchantAfterSaleReply(item)) {
    if (status && SILENT_AFTER_SALE_STATUSES.has(status)) return "silent";
    if (!status && /售后申请已提交|退款处理中|商家已同意|进入自动退款|退款已发起/u.test(title) && !/退款已完成|退款已到账|退款已确认|退款.*失败|寄回|驳回|回复/u.test(title)) {
      return "silent";
    }
  }
  if (!type) {
    if (/^(?:订单已创建|支付成功|支付已确认|退款处理中|退款已发起|售后申请已提交)$/u.test(title)) return "silent";
    if (/买家主动取消/u.test(preview)) return "silent";
  }

  if (isMerchantAfterSaleReply(item)) return "actionable";
  if (type === "payment_review") return "actionable";
  if (status && ACTIONABLE_AFTER_SALE_STATUSES.has(status)) return "actionable";
  if (/寄回|退回|补充|驳回|失败|未通过|即将自动确认收货|待处理|请核对|支付审核/u.test(`${title} ${preview}`)) {
    return "actionable";
  }
  return "outcome";
}

function formatAmount(amount?: number): string | null {
  return typeof amount === "number" && Number.isFinite(amount) && amount > 0 ? `¥${amount.toFixed(2)}` : null;
}

function stripInternalJargon(text: string): string {
  return text
    .replace(/[，,。.\s]*(?:占用)?库存已释放/gu, "")
    .replace(/渠道已确认退款/gu, "退款已原路退回")
    .replace(/渠道确认退款/gu, "退款已原路退回")
    .replace(/店铺履约状态已更新[：:，,\s]*/gu, "")
    .replace(/进入待履约状态/gu, "商家正在为您准备商品")
    .replace(/进入自动退款队列/gu, "正在办理原路退款")
    .replace(/\s+/gu, " ")
    .trim();
}

export function sanitizeConsumerTradeCopy(item: MessageInboxItem): SanitizedTradeCopy {
  const type = item.notificationType ?? "";
  const status = item.tradeMeta?.status ?? "";
  const amountText = formatAmount(item.tradeMeta?.amount);
  const rawTitle = stripInternalJargon(item.title);
  const rawPreview = stripInternalJargon(item.preview);
  const genericBody = !rawPreview || /^(?:售后状态已更新|订单状态已更新|状态已更新)$/u.test(rawPreview);

  if (isMerchantAfterSaleReply(item)) {
    return {
      title: "商家发来售后消息",
      preview: genericBody ? "请查看商家回复并及时处理" : rawPreview,
      badge: "待回复",
      badgeTone: "action",
    };
  }
  if (status === "awaiting_consumer") {
    return {
      title: "售后需补充信息",
      preview: genericBody ? "商家需要您补充照片或说明，请及时处理" : rawPreview,
      badge: "待补充",
      badgeTone: "action",
    };
  }
  if (status === "awaiting_consumer_return" || status === "awaiting_return" || /寄回|退回物流/u.test(rawTitle)) {
    return {
      title: "请寄回退换商品",
      preview: genericBody ? "商家已同意退换货，请填写退回物流单号" : rawPreview,
      badge: "待寄回",
      badgeTone: "action",
    };
  }
  if (status === "merchant_rejected" || status === "rejected" || status === "return_rejected" || /未通过|已驳回|已拒绝/u.test(rawTitle)) {
    return {
      title: "售后申请未通过",
      preview: genericBody ? "商家已回复处理结果，可查看详情或联系客服" : rawPreview,
      badge: "待查看",
      badgeTone: "action",
    };
  }
  if (status === "replacement_shipped") {
    return {
      title: "换货/补发商品已寄出",
      preview: genericBody ? "商家已为您寄出商品，请注意查收确认" : rawPreview,
      badge: "已寄出",
      badgeTone: "info",
    };
  }
  if (status === "refund_failed" || /退款.*失败/u.test(rawTitle)) {
    return {
      title: "退款未完成",
      preview: genericBody ? "原路退款暂未成功，请进入售后查看处理方案" : rawPreview,
      badge: "待处理",
      badgeTone: "action",
    };
  }
  if (status === "refund_confirmed" || (type === "refund" && !/失败/u.test(rawTitle)) || /退款已完成|退款已到账|退款已确认/u.test(rawTitle)) {
    return {
      title: amountText ? `退款已到账 · ${amountText}` : "退款已到账",
      preview: genericBody || /确认退款|已办结/u.test(item.preview)
        ? (amountText ? `${amountText} 已原路退回您的支付账户，请注意查收` : "退款已原路退回您的支付账户，请注意查收")
        : rawPreview,
      badge: "已到账",
      badgeTone: "success",
    };
  }
  if (status === "resolved" || /换货已完成|补发已完成|售后已完成/u.test(rawTitle)) {
    return {
      title: rawTitle || "售后已完成",
      preview: genericBody ? "本次售后服务已处理完成" : rawPreview,
      badge: "已完成",
      badgeTone: "success",
    };
  }
  if (status === "shipped" || /已发货|已发出/u.test(rawTitle)) {
    return {
      title: "商品已发出",
      preview: genericBody ? "商家已安排发货，点击查看物流进度" : rawPreview,
      badge: "已发货",
      badgeTone: "info",
    };
  }
  if (status === "delivered" || /已签收|已送达/u.test(rawTitle)) {
    return {
      title: "包裹已送达",
      preview: genericBody ? "请查收包裹并在确认无误后确认收货" : rawPreview,
      badge: "已送达",
      badgeTone: "info",
    };
  }
  if (/即将自动确认收货/u.test(rawTitle)) {
    return {
      title: "订单即将自动确认收货",
      preview: genericBody ? "如商品有异常请及时申请售后" : rawPreview,
      badge: "待确认",
      badgeTone: "action",
    };
  }
  if (/自动确认收货/u.test(rawTitle)) {
    return {
      title: "订单已确认收货",
      preview: genericBody ? "订单已自动确认收货，感谢您的购买" : rawPreview,
      badge: "已完成",
      badgeTone: "success",
    };
  }
  if (status === "cancelled" || /已取消|已关闭/u.test(rawTitle)) {
    return {
      title: "订单已取消",
      preview: genericBody || /库存/u.test(item.preview) ? "订单已关闭，如需购买可重新下单" : rawPreview,
      badge: "已取消",
      badgeTone: "muted",
    };
  }
  if (type === "payment_review") {
    return {
      title: rawTitle || "支付状态待确认",
      preview: genericBody ? "请查看订单支付结果，如有疑问可联系客服" : rawPreview,
      badge: "待确认",
      badgeTone: "action",
    };
  }
  return {
    title: rawTitle || "订单进展更新",
    preview: genericBody ? "点击查看最新订单与售后进度" : rawPreview,
    badge: "进展",
    badgeTone: "info",
  };
}

function shortReference(value?: string): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  return trimmed.length > 10 ? trimmed.slice(-8) : trimmed;
}

export function groupTradeNotifications(items: readonly MessageInboxItem[]): readonly TradeOrderGroup[] {
  const buckets = new Map<string, {
    orderId?: string;
    orderNo?: string;
    afterSaleId?: string;
    requestNo?: string;
    milestones: TradeMilestone[];
    unreadIds: string[];
  }>();

  for (const item of items) {
    if (!isTradeNotification(item)) continue;
    const orderId = item.tradeMeta?.orderId ?? (item.target?.kind === "order" ? item.target.id : undefined);
    const afterSaleId = item.tradeMeta?.afterSaleId ?? (item.target?.kind === "after-sale" ? item.target.id : undefined);
    const key = orderId ? `order:${orderId}` : afterSaleId ? `after-sale:${afterSaleId}` : `notice:${item.id}`;
    const classification = classifyTradeNotification(item);
    if (classification === "silent") continue;

    const existing = buckets.get(key) ?? {
      orderId,
      orderNo: item.tradeMeta?.orderNo,
      afterSaleId,
      requestNo: item.tradeMeta?.requestNo,
      milestones: [],
      unreadIds: [],
    };
    if (!existing.orderId && orderId) existing.orderId = orderId;
    if (!existing.orderNo && item.tradeMeta?.orderNo) existing.orderNo = item.tradeMeta.orderNo;
    if (!existing.afterSaleId && afterSaleId) existing.afterSaleId = afterSaleId;
    if (!existing.requestNo && item.tradeMeta?.requestNo) existing.requestNo = item.tradeMeta.requestNo;

    const clean = sanitizeConsumerTradeCopy(item);
    const openChat = isMerchantAfterSaleReply(item);
    if (item.unread > 0) existing.unreadIds.push(item.id);

    const duplicate = existing.milestones.some(previous => (
      previous.title === clean.title
      && previous.preview === clean.preview
      && Math.abs(Date.parse(previous.updatedAt) - Date.parse(item.updatedAt)) <= 120_000
    ));
    if (!duplicate) {
      existing.milestones.push({
        id: item.id,
        item,
        classification,
        ...clean,
        updatedAt: item.updatedAt,
        unread: item.unread,
        openChat,
      });
    }
    buckets.set(key, existing);
  }

  const groups: TradeOrderGroup[] = [];
  for (const [key, bucket] of buckets) {
    if (!bucket.milestones.length) continue;
    const sorted = [...bucket.milestones].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    const latest = sorted[0]!;
    const shortOrder = shortReference(bucket.orderNo);
    const shortRequest = shortReference(bucket.requestNo);
    const headerLabel = shortOrder ? `订单 ${shortOrder}` : shortRequest ? `售后 ${shortRequest}` : "订单进展";
    const latestIsAfterSale = latest.item.notificationType === "after_sale"
      || latest.item.notificationType === "refund"
      || latest.item.target?.kind === "after-sale"
      || Boolean(latest.item.tradeMeta?.afterSaleId);
    const latestAfterSaleId = latestIsAfterSale
      ? (latest.item.tradeMeta?.afterSaleId ?? (latest.item.target?.kind === "after-sale" ? latest.item.target.id : undefined) ?? bucket.afterSaleId)
      : undefined;
    const openChat = latest.openChat;
    const actionLabel = openChat
      ? "去沟通 ›"
      : latestAfterSaleId && latest.classification === "actionable"
        ? "去处理 ›"
        : latestAfterSaleId
          ? "查看售后 ›"
          : bucket.orderId
            ? "查看订单 ›"
            : "查看详情 ›";
    groups.push({
      key,
      orderId: bucket.orderId,
      orderNo: bucket.orderNo,
      afterSaleId: bucket.afterSaleId,
      latestAfterSaleId,
      requestNo: bucket.requestNo,
      headerLabel,
      latest,
      milestones: sorted,
      unreadCount: bucket.unreadIds.length,
      unreadIds: bucket.unreadIds,
      openChat,
      actionLabel,
    });
  }

  return groups.sort((a, b) => Date.parse(b.latest.updatedAt) - Date.parse(a.latest.updatedAt));
}

export function partitionMessageInbox(items: readonly MessageInboxItem[]): PartitionedInbox {
  const tradeItems: MessageInboxItem[] = [];
  const nonTradeItems: MessageInboxItem[] = [];
  for (const item of items) {
    if (isTradeNotification(item)) tradeItems.push(item);
    else nonTradeItems.push(item);
  }
  const tradeGroups = groupTradeNotifications(tradeItems);
  const latestGroup = tradeGroups[0];
  const tradeChannel: TradeChannelSummary | null = latestGroup
    ? {
        title: "交易与订单通知",
        preview: latestGroup.headerLabel !== "订单进展"
          ? `${latestGroup.headerLabel} · ${latestGroup.latest.title}`
          : latestGroup.latest.title,
        updatedAt: latestGroup.latest.updatedAt,
        unread: tradeGroups.reduce((sum, group) => sum + group.unreadCount, 0),
        groupCount: tradeGroups.length,
      }
    : null;
  return { tradeChannel, tradeGroups, nonTradeItems };
}
