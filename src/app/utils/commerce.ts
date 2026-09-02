import type { ApiOrder, ApiOrderSummary } from "../features/orders/types";

export type CommerceCatalogItem = {
  id: number;
  remoteId?: string;
  img: string;
};

export type DisplayOrder = {
  id: string;
  remoteId?: string;
  title: string;
  status: string;
  step: number;
  date: string;
  delivery: string;
  price: string;
  material: string;
  size: string;
  tracking: string;
  itemIds: number[];
  img: string;
  lines?: DisplayOrderLine[];
  fulfillments?: DisplayOrderFulfillment[];
};

export type DisplayOrderLine = {
  id: string;
  productId?: number;
  variantId?: string;
  name: string;
  image: string;
  sku?: string;
  variant: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
};

export type DisplayOrderFulfillment = {
  id: string;
  storeName: string;
  status: string;
  statusCode: string;
  trackingCarrier?: string;
  trackingNo?: string;
};

const ORDER_STATUS: Record<ApiOrder["status"], { label: string; step: number; delivery: string }> = {
  pending_payment: { label: "待支付", step: 0, delivery: "支付后开始处理订单" },
  paid: { label: "设计确认中", step: 0, delivery: "预计 7-14 个工作日内发货" },
  processing: { label: "制作中", step: 2, delivery: "正在制作，完成后安排配送" },
  shipped: { label: "已发货", step: 5, delivery: "物流运输中" },
  completed: { label: "已完成", step: 6, delivery: "订单已完成" },
  cancelled: { label: "已取消", step: 0, delivery: "订单已取消" },
  refunded: { label: "已退款", step: 0, delivery: "退款已处理" },
};

const FULFILLMENT_STATUS: Record<string, string> = {
  pending_payment: "待付款",
  paid: "待生产",
  processing: "生产中",
  shipped: "已发货",
  completed: "已完成",
  cancelled: "已取消",
  refunded: "已退款",
};

function itemCustomization(item: ApiOrder["order_items"][number] | undefined, key: string) {
  const value = item?.customization?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function apiOrderToDisplayOrder(
  order: ApiOrder,
  catalog: readonly CommerceCatalogItem[],
): DisplayOrder {
  const status = ORDER_STATUS[order.status] ?? ORDER_STATUS.pending_payment;
  const itemIds = order.order_items
    .map(item => catalog.find(product => product.remoteId === item.product_id)?.id)
    .filter((id): id is number => typeof id === "number");
  const firstItem = order.order_items[0];
  const firstCatalogItem = catalog.find(product => product.remoteId === firstItem?.product_id);
  const itemCount = order.order_items.reduce((sum, item) => sum + Number(item.quantity || 0), 0);
  const createdAt = new Date(order.created_at);
  const lines: DisplayOrderLine[] = order.order_items.map(item => {
    const catalogItem = catalog.find(product => product.remoteId === item.product_id);
    const quantity = Math.max(Number(item.quantity) || 1, 1);
    return {
      id: item.id,
      productId: catalogItem?.id,
      variantId: item.variant_id || undefined,
      name: item.product_name,
      image: item.product_image || catalogItem?.img || "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
      sku: item.sku || undefined,
      variant: itemCustomization(item, "variant_name") ?? itemCustomization(item, "size") ?? "标准规格",
      quantity,
      unitPrice: `¥${Number(item.unit_price || 0).toLocaleString("zh-CN")}`,
      lineTotal: `¥${Number(item.line_total || Number(item.unit_price || 0) * quantity).toLocaleString("zh-CN")}`,
    };
  });
  const fulfillments: DisplayOrderFulfillment[] = (order.order_fulfillments ?? []).map(fulfillment => ({
    id: fulfillment.id,
    storeName: fulfillment.store_name || "店铺",
    status: FULFILLMENT_STATUS[fulfillment.status] ?? fulfillment.status,
    statusCode:fulfillment.status,
    trackingCarrier: fulfillment.tracking_carrier || undefined,
    trackingNo: fulfillment.tracking_no || undefined,
  }));
  const trackedFulfillments = fulfillments.filter(fulfillment => fulfillment.trackingNo);
  const tracking = order.tracking_no
    ? [order.tracking_carrier, order.tracking_no].filter(Boolean).join(" · ")
    : trackedFulfillments.length === 1
      ? [trackedFulfillments[0].trackingCarrier, trackedFulfillments[0].trackingNo].filter(Boolean).join(" · ")
      : trackedFulfillments.length > 1
        ? `${trackedFulfillments.length} 个包裹运输中`
        : "待更新";

  return {
    id: `#${order.order_no}`,
    remoteId: order.id,
    title: order.order_items.length > 1
      ? `${firstItem?.product_name ?? "定制商品"} 等 ${itemCount} 件`
      : itemCount > 1 ? `${firstItem?.product_name ?? "定制商品"} · ${itemCount} 件` : firstItem?.product_name ?? "定制商品",
    status: status.label,
    step: status.step,
    date: Number.isNaN(createdAt.getTime()) ? order.created_at : createdAt.toLocaleDateString("zh-CN"),
    delivery: status.delivery,
    price: `¥${Number(order.total || 0).toLocaleString("zh-CN")}`,
    material: itemCustomization(firstItem, "material") ?? "定制商品",
    size: itemCustomization(firstItem, "size") ?? `${Math.max(itemCount, 1)} 件`,
    tracking,
    itemIds,
    img: firstItem?.product_image || firstCatalogItem?.img || "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    lines,
    fulfillments,
  };
}

export function apiOrderSummaryToDisplayOrder(order: ApiOrderSummary): DisplayOrder {
  const status = ORDER_STATUS[order.status] ?? ORDER_STATUS.pending_payment;
  const createdAt = new Date(order.created_at);
  const itemTitle = order.first_item?.product_name ?? "定制商品";
  return {
    id: `#${order.order_no}`,
    remoteId: order.id,
    title: order.item_count > 1 ? `${itemTitle} 等 ${order.item_count} 件` : itemTitle,
    status: status.label,
    step: status.step,
    date: Number.isNaN(createdAt.getTime()) ? order.created_at : createdAt.toLocaleDateString("zh-CN"),
    delivery: status.delivery,
    price: `¥${Number(order.total).toLocaleString("zh-CN")}`,
    material: "订单摘要",
    size: `${Math.max(order.item_count, 0)} 件`,
    tracking: "打开后读取服务端详情",
    itemIds: [],
    img: order.first_item?.product_image || "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
  };
}
