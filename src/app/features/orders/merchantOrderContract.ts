import type { ApiOrderFulfillment, ApiOrderItem, MerchantFulfillmentQueueItem, MerchantOrderAction, MerchantOrderStatus, OrderQueuePage } from "./types";

export type MerchantReceipt = Omit<ApiOrderFulfillment, "orders" | "order_items"> & { updated_at: string };
export type MerchantDetail = MerchantReceipt & { order_items: ApiOrderItem[]; orders: Omit<NonNullable<ApiOrderFulfillment["orders"]>, "user_id"> };
export interface MerchantCommand { readonly action: MerchantOrderAction; readonly note: string; readonly tracking_carrier: string; readonly tracking_no: string; }
export const merchantUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const statuses = ["pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded"] as const;
const actions = {
  start_processing: { from: "paid", to: "processing", field: "processing_at" },
  ship: { from: "processing", to: "shipped", field: "shipped_at" },
  update_tracking: { from: "shipped", to: "shipped", field: "shipped_at" },
} as const;
const invalid = () => new Error("店铺订单数据或归属校验失败，请重新读取。");
export function merchantRecord(value: unknown): Record<string, unknown> { if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid(); return value as Record<string, unknown>; }
function text(value: unknown, optional = false): string { if (optional && value == null) return ""; if (typeof value !== "string" || !optional && !value.trim()) throw invalid(); return value; }
function uuid(value: unknown): string { if (typeof value !== "string" || !merchantUuid.test(value)) throw invalid(); return value; }
function date(value: unknown): string { const result = text(value); if (!/^\d{4}-\d{2}-\d{2}T/u.test(result) || !Number.isFinite(Date.parse(result))) throw invalid(); return result; }
function amount(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(Math.round(value * 100)) || value < 0 || Math.round(value * 100) / 100 !== value) throw invalid(); return value; }
function status(value: unknown): MerchantReceipt["status"] { if (!statuses.includes(value as MerchantReceipt["status"])) throw invalid(); return value as MerchantReceipt["status"]; }
export function decodeMerchantReceipt(value: unknown, storeId: string, id: string): MerchantReceipt {
  const row = merchantRecord(value);
  if (uuid(row.id) !== id || uuid(row.store_id) !== storeId) throw invalid();
  return { id, store_id: storeId, order_id: uuid(row.order_id), store_name: text(row.store_name), status: status(row.status), subtotal: amount(row.subtotal), merchant_note: text(row.merchant_note, true),
    tracking_carrier: text(row.tracking_carrier, true) || null, tracking_no: text(row.tracking_no, true) || null, created_at: date(row.created_at), updated_at: date(row.updated_at),
    processing_at: row.processing_at == null ? null : date(row.processing_at), shipped_at: row.shipped_at == null ? null : date(row.shipped_at), completed_at: row.completed_at == null ? null : date(row.completed_at),
    cancelled_at: row.cancelled_at == null ? null : date(row.cancelled_at), refunded_at: row.refunded_at == null ? null : date(row.refunded_at) };
}
export function decodeMerchantDetail(value: unknown, storeId: string, id: string): MerchantDetail {
  const row = merchantRecord(value), receipt = decodeMerchantReceipt(row, storeId, id), order = merchantRecord(row.orders);
  if (uuid(order.id) !== receipt.order_id || !["unpaid", "paid", "refunding", "refunded", "failed"].includes(String(order.payment_status)) || !Array.isArray(row.order_items) || row.order_items.length < 1 || row.order_items.length > 50) throw invalid();
  const items = row.order_items.map(value => {
    const item = merchantRecord(value);
    if (uuid(item.store_id) !== storeId || uuid(item.fulfillment_id) !== id || !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1) throw invalid();
    return { id: uuid(item.id), store_id: storeId, fulfillment_id: id, product_id: item.product_id == null ? null : uuid(item.product_id), variant_id: item.variant_id == null ? null : uuid(item.variant_id),
      product_name: text(item.product_name), product_image: text(item.product_image, true) || null, sku: text(item.sku, true) || null, ...(item.variant_name ? { variant_name: text(item.variant_name) } : {}), unit_price: amount(item.unit_price), quantity: Number(item.quantity), line_total: amount(item.line_total), customization: { ...merchantRecord(item.customization) } };
  });
  if (new Set(items.map(item => item.id)).size !== items.length || items.reduce((sum, item) => sum + Math.round(item.line_total * 100), 0) !== Math.round(receipt.subtotal * 100)) throw invalid();
  const address = order.addresses == null ? null : merchantRecord(order.addresses), currency = text(order.currency);
  if (!/^[A-Z]{3}$/u.test(currency)) throw invalid();
  return { ...receipt, order_items: items, orders: { id: receipt.order_id, order_no: text(order.order_no), payment_status: order.payment_status as MerchantDetail["orders"]["payment_status"], note: text(order.note, true), currency, created_at: date(order.created_at),
    addresses: address ? { recipient: text(address.recipient), phone: text(address.phone), province: text(address.province, true), city: text(address.city, true), district: text(address.district, true), detail: text(address.detail) } : null } };
}
export function decodeMerchantQueue(value: unknown, requestedStatus: MerchantOrderStatus, limit: number, cursor?: string | null): OrderQueuePage<MerchantFulfillmentQueueItem> {
  const row = merchantRecord(value), next = row.next_cursor;
  if (!Array.isArray(row.items) || row.items.length > limit || !(next === null || typeof next === "string" && /^[\w-]{1,2000}$/u.test(next)) || row.has_more !== (next !== null) || next !== null && (next === cursor || row.items.length !== limit)) throw invalid();
  const items = row.items.map(value => {
    const r = merchantRecord(value), current = status(r.status), currency = text(r.currency);
    if (requestedStatus !== "all" && current !== requestedStatus || !Number.isSafeInteger(r.item_count) || Number(r.item_count) < 1 || !/^[A-Z]{3}$/u.test(currency)) throw invalid();
    return {
      id: uuid(r.id), order_id: uuid(r.order_id), order_no: text(r.order_no), status: current, subtotal: amount(r.subtotal), currency, item_count: Number(r.item_count), order_created_at: date(r.order_created_at), created_at: date(r.created_at), updated_at: date(r.updated_at),
      ...(r.first_product_name !== undefined ? { first_product_name: text(r.first_product_name, true) || null } : {}),
      ...(r.first_product_image !== undefined ? { first_product_image: text(r.first_product_image, true) || null } : {}),
      ...(typeof r.has_customization === "boolean" ? { has_customization: r.has_customization } : {}),
      ...(r.buyer_name !== undefined ? { buyer_name: text(r.buyer_name, true) || null } : {}),
      ...(r.tracking_carrier !== undefined ? { tracking_carrier: text(r.tracking_carrier, true) || null } : {}),
      ...(r.tracking_no !== undefined ? { tracking_no: text(r.tracking_no, true) || null } : {}),
      ...(r.shipped_at !== undefined ? { shipped_at: r.shipped_at == null ? null : date(r.shipped_at) } : {}),
      ...(r.open_after_sale_id !== undefined ? { open_after_sale_id: r.open_after_sale_id == null ? null : uuid(r.open_after_sale_id) } : {}),
      ...(r.open_after_sale_status !== undefined ? { open_after_sale_status: text(r.open_after_sale_status, true) || null } : {}),
      ...(r.open_after_sale_type !== undefined ? { open_after_sale_type: text(r.open_after_sale_type, true) || null } : {}),
    };
  });
  if (new Set(items.map(item => item.id)).size !== items.length) throw invalid();
  return { items, next_cursor: next as string | null, has_more: Boolean(next) };
}
export function normalizeMerchantCommand(original: MerchantReceipt, input: MerchantCommand): MerchantCommand {
  if (!Object.hasOwn(actions, input.action) || original.status !== actions[input.action].from) throw new Error("履约状态已变化，请先刷新详情。");
  const command = { action: input.action, note: input.note.trim(), tracking_carrier: input.tracking_carrier.trim(), tracking_no: input.tracking_no.trim() };
  if (command.note.length > 500 || command.tracking_carrier.length > 100 || command.tracking_no.length > 120 || (command.action === "ship" || command.action === "update_tracking") && (command.tracking_carrier.length < 2 || command.tracking_no.length < 5)) throw new Error("请填写有效物流公司与运单号；备注最多 500 字。");
  return command;
}
function sameScope(original: MerchantReceipt, row: MerchantReceipt) {
  if (row.id !== original.id || row.order_id !== original.order_id || row.store_id !== original.store_id || row.subtotal !== original.subtotal || row.created_at !== original.created_at || Date.parse(row.updated_at) < Date.parse(original.updated_at)) throw invalid();
}
export function assertMerchantReceipt(original: MerchantReceipt, command: MerchantCommand, receipt: MerchantReceipt) {
  sameScope(original, receipt); const rule = actions[command.action];
  const noteMatches = command.action === "update_tracking" ? (!command.note || receipt.merchant_note === command.note) : receipt.merchant_note === command.note;
  if (receipt.status !== rule.to || !receipt[rule.field] || !noteMatches || (command.tracking_no && receipt.tracking_no !== command.tracking_no) || (command.tracking_carrier && receipt.tracking_carrier !== command.tracking_carrier)) throw new Error("履约操作回执与原操作不一致，请保留原操作重试。");
}
export function assertMerchantAuthority(receipt: MerchantReceipt, command: MerchantCommand, detail: MerchantDetail) {
  sameScope(receipt, detail); const field = actions[command.action].field;
  const allowed = command.action === "start_processing" ? ["processing", "shipped", "completed", "cancelled", "refunded"] : ["shipped", "completed", "cancelled", "refunded"];
  if (!allowed.includes(detail.status) || detail[field] !== receipt[field] || (command.action === "ship" || command.action === "update_tracking") && (detail.tracking_carrier !== receipt.tracking_carrier || detail.tracking_no !== receipt.tracking_no)) throw new Error("最新详情尚未确认本次履约变更，请继续重读；不会再次提交。");
}
