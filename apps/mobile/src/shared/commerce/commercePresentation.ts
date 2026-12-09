import type { CommerceCartItem, CommerceOrder, CommerceOrderStatus, CommercePaymentStatus } from "./commerceTypes.ts";
import { formatMoney } from "./money.ts";
import { consumerPages } from "../messages/consumerPages.ts";

export type CommerceOrderFilter = "all" | "pending_payment" | "pending_shipment" | "pending_receipt" | "completed";

export const commerceOrderStatusLabel: Readonly<Record<CommerceOrderStatus, string>> = {
  pending_payment: "待支付",
  paid: "已支付",
  processing: "制作中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

export const commercePaymentStatusLabel: Readonly<Record<CommercePaymentStatus, string>> = {
  unpaid: "未支付",
  paid: "已支付",
  refunding: "退款处理中",
  refunded: "已退款",
  failed: "支付失败",
};

export function matchesCommerceOrderFilter(status: CommerceOrderStatus, filter: CommerceOrderFilter): boolean {
  if (filter === "all") return true;
  if (filter === "pending_shipment") return status === "paid" || status === "processing";
  if (filter === "pending_receipt") return status === "shipped";
  return status === filter;
}

/** Checkout shows 199****7929; editing an address and placing the order keep the full number. */
export function maskPhone(phone: string): string {
  const value = phone.trim(), digits = value.replace(/\D/gu, "");
  if (digits.length < 7) return value;
  return `${digits.slice(0, 3)}****${digits.slice(-4)}`;
}

export function formatCommerceMoney(amount: number, currency: string): string {
  return formatMoney(amount, currency);
}

export function formatCommerceDate(value: string): string {
  return new Date(value).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** Reference total of the listed prices; null when any line has no price or currencies differ (checkout confirms the amount). */
export function cartReferenceTotal(items: readonly CommerceCartItem[]): { readonly amount: number; readonly currency: string } | null {
  if (!items.length || items.some(item => !item.product)) return null;
  const currency = items[0]!.product!.currency;
  if (items.some(item => item.product!.currency !== currency)) return null;
  // Integer cents: 0.1 + 0.2 never shows as ¥0.30000000000000004.
  return { amount: items.reduce((sum, item) => sum + Math.round(item.product!.basePrice * 100) * item.quantity, 0) / 100, currency };
}

/** One plain sentence under the status: what happens next and by when. */
export function orderStatusHint(order: Pick<CommerceOrder, "status" | "paymentDueAt" | "updatedAt">): string {
  if (order.status === "pending_payment" && order.paymentDueAt) return `请在 ${formatCommerceDate(order.paymentDueAt)} 前支付，超时自动关闭`;
  if (order.status === "shipped") return consumerPages.orders.receipt.hint;
  return `更新于 ${formatCommerceDate(order.updatedAt)}`;
}

/** After-sales entry is available once paid (including viewing existing refund records). */
export function afterSaleAvailable(order: Pick<CommerceOrder, "paymentStatus"> & { readonly status?: CommerceOrderStatus }): boolean {
  return order.paymentStatus !== "unpaid" && order.paymentStatus !== "failed";
}

/** New after-sale applications exclude unpaid, cancelled, and already fully refunded orders. */
export function afterSaleApplyEligible(order: Pick<CommerceOrder, "paymentStatus"> & { readonly status?: CommerceOrderStatus }): boolean {
  if (order.status === "cancelled" || order.status === "refunded") return false;
  return order.paymentStatus === "paid";
}
