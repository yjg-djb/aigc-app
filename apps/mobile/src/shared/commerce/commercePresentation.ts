import type { CommerceOrderStatus, CommercePaymentStatus } from "./commerceTypes.ts";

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

export function formatCommerceMoney(amount: number, currency: string): string {
  const value = amount.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return currency === "CNY" ? `¥${value}` : `${currency} ${value}`;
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
