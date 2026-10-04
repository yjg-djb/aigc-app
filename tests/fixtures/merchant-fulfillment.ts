import type { MerchantCommand, MerchantDetail } from "../../src/app/features/orders/merchantOrderContract";
export const merchantId = (suffix: number) => `a4400000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
export const actorId = merchantId(1), storeId = merchantId(2), fulfillmentId = merchantId(3), orderId = merchantId(4), itemId = merchantId(5), key = merchantId(6);
export const created = "2026-10-04T00:00:00.000Z", changed = "2026-10-04T01:00:00.000Z";
export const detail: MerchantDetail = { id: fulfillmentId, order_id: orderId, store_id: storeId, store_name: "本机测试店铺", status: "processing", subtotal: 20, created_at: created, updated_at: created,
  merchant_note: "原始履约备注", tracking_carrier: null, tracking_no: null, processing_at: created, shipped_at: null, completed_at: null, cancelled_at: null, refunded_at: null,
  orders: { id: orderId, order_no: "OD-LOCAL-ONLY", payment_status: "paid", currency: "CNY", created_at: created, addresses: null, note: "" },
  order_items: [{ id: itemId, store_id: storeId, fulfillment_id: fulfillmentId, product_id: null, variant_id: null, product_name: "合成测试商品", product_image: null, sku: null, quantity: 1, unit_price: 20, line_total: 20, customization: {} }] };
export const command: MerchantCommand = { action: "ship", note: "已核对物流凭证", tracking_carrier: "测试物流", tracking_no: "LOCAL123456" };
export const shipped: MerchantDetail = { ...detail, status: "shipped", updated_at: changed, shipped_at: changed, merchant_note: command.note, tracking_carrier: command.tracking_carrier, tracking_no: command.tracking_no };
export const queue = { items: [{ id: fulfillmentId, order_id: orderId, order_no: detail.orders.order_no, status: detail.status, subtotal: detail.subtotal, currency: "CNY", created_at: created, updated_at: created, order_created_at: created, item_count: 1 }], has_more: false, next_cursor: null };
export const store = { id: storeId, name: "本机测试店铺", slug: "local-test", store_type: "merchant" as const, status: "active" as const };
export function deferred<T>() { let resolve!: (value: T) => void, reject!: (reason: unknown) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
