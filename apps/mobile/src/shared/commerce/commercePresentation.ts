import type { CommerceOrderStatus, CommercePaymentStatus } from "./commerceTypes.ts";
import { formatMoney } from "./money.ts";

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
