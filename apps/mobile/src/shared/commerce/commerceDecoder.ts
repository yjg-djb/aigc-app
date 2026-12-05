import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  CommerceAddress,
  CommerceOrderBucket,
  CommerceCartItem,
  CommerceCartSnapshot,
  CommerceCheckoutPreflight,
  CommerceOrder,
  CommerceOrderSubmissionIntent,
  CommerceOrderAddress,
  CommerceOrderFulfillment,
  CommerceOrderItem,
  CommerceOrderPage,
  CommerceOrderSummary,
  CommerceOrderStatus,
  CommercePaymentStatus,
} from "./commerceTypes.ts";

type UnknownRecord = Record<string, unknown>;
const ADDRESS_COLLECTION_LIMIT=20;
const CART_COLLECTION_LIMIT=50;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function invalid(path: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_COMMERCE_API_RESPONSE",
    message: "交易服务返回的数据格式无效。",
    details: { path },
  });
}

function record(value: unknown, path: string): UnknownRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid(path);
  return value as UnknownRecord;
}

function array(value: unknown, path: string): readonly unknown[] {
  return Array.isArray(value) ? value : invalid(path);
}

function text(value: unknown, path: string): string {
  return typeof value === "string" ? value : invalid(path);
}

function nonEmptyText(value: unknown, path: string): string {
  const result = text(value, path).trim();
  return result ? result : invalid(path);
}

function nullableText(value: unknown, path: string): string | null {
  return value === null || value === undefined ? null : text(value, path);
}

function booleanValue(value: unknown, path: string): boolean {
  return typeof value === "boolean" ? value : invalid(path);
}

function numberValue(value: unknown, path: string, minimum = 0): number {
  return typeof value === "number" && Number.isFinite(value) && value >= minimum ? value : invalid(path);
}

function integer(value: unknown, path: string, minimum = 0): number {
  const result = numberValue(value, path, minimum);
  return Number.isInteger(result) ? result : invalid(path);
}

function dateText(value: unknown, path: string): string {
  const result = nonEmptyText(value, path);
  return Number.isFinite(new Date(result).getTime()) ? result : invalid(path);
}

function nullableDateText(value: unknown, path: string): string | null {
  return value === null || value === undefined ? null : dateText(value, path);
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : invalid(path);
}

function unknownRecord(value: unknown, path: string): Readonly<Record<string, unknown>> {
  return record(value, path);
}

const ORDER_STATUSES: readonly CommerceOrderStatus[] = [
  "pending_payment", "paid", "processing", "shipped", "completed", "cancelled", "refunded",
];
const PAYMENT_STATUSES: readonly CommercePaymentStatus[] = ["unpaid", "paid", "refunding", "refunded", "failed"];

export function decodeCommerceAddress(value: unknown, path = "address"): CommerceAddress {
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    recipient: nonEmptyText(source.recipient, `${path}.recipient`),
    phone: nonEmptyText(source.phone, `${path}.phone`),
    province: text(source.province, `${path}.province`),
    city: text(source.city, `${path}.city`),
    district: text(source.district, `${path}.district`),
    detail: nonEmptyText(source.detail, `${path}.detail`),
    isDefault: booleanValue(source.is_default, `${path}.is_default`),
    createdAt: dateText(source.created_at, `${path}.created_at`),
    updatedAt: dateText(source.updated_at, `${path}.updated_at`),
  };
}

export function decodeCommerceAddressList(value: unknown): readonly CommerceAddress[] {
  const source = record(value, "addresses");
  const items=array(source.items, "addresses.items");
  if(integer(source.item_limit,"addresses.item_limit",1)!==ADDRESS_COLLECTION_LIMIT||items.length>ADDRESS_COLLECTION_LIMIT)return invalid("addresses.item_limit");
  return items.map((item, index) => decodeCommerceAddress(item, `addresses.items[${index}]`));
}

function decodeCartProduct(value: unknown, path: string): CommerceCartItem["product"] {
  if (value === undefined || value === null) return null;
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    name: nonEmptyText(source.name, `${path}.name`),
    coverUrl: nullableText(source.cover_url, `${path}.cover_url`),
    basePrice: numberValue(source.base_price, `${path}.base_price`),
    currency: nonEmptyText(source.currency, `${path}.currency`),
    priceVersion: nonEmptyText(source.price_version, `${path}.price_version`),
    variantName: nullableText(source.variant_name, `${path}.variant_name`),
    ...(source.store_id !== undefined ? { storeId: nullableText(source.store_id, `${path}.store_id`) } : {}),
    ...(source.store_name !== undefined ? { storeName: nullableText(source.store_name, `${path}.store_name`) } : {}),
    ...(typeof source.shipping_fee === "number" && Number.isFinite(source.shipping_fee) && source.shipping_fee >= 0 ? { shippingFee: source.shipping_fee } : {}),
    ...(source.after_sales_summary !== undefined ? { afterSalesSummary: nullableText(source.after_sales_summary, `${path}.after_sales_summary`) } : {}),
    ...(typeof source.customizable === "boolean" ? { customizable: source.customizable } : {}),
    ...(typeof source.available === "boolean" ? { available: source.available } : {}),
    ...(source.stock === null || (typeof source.stock === "number" && Number.isFinite(source.stock) && source.stock >= 0) ? { stock: source.stock } : {}),
    ...(source.availability_reason === null || (typeof source.availability_reason === "string" && ["product_or_store_unavailable", "variant_required", "variant_unavailable", "out_of_stock", "insufficient_stock"].includes(source.availability_reason))
      ? { availabilityReason: source.availability_reason as NonNullable<CommerceCartItem["product"]>["availabilityReason"] }
      : {}),
  };
}

export function decodeCommerceCartItem(value: unknown, path = "cartItem"): CommerceCartItem {
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    productId: nonEmptyText(source.product_id, `${path}.product_id`),
    variantId: nullableText(source.variant_id, `${path}.variant_id`),
    quantity: integer(source.quantity, `${path}.quantity`, 1),
    customization: unknownRecord(source.customization, `${path}.customization`),
    product: decodeCartProduct(source.products, `${path}.products`),
    createdAt: dateText(source.created_at, `${path}.created_at`),
    updatedAt: dateText(source.updated_at, `${path}.updated_at`),
  };
}

export function decodeCommerceCart(value: unknown): readonly CommerceCartItem[] {
  return decodeCommerceCartSnapshot(value).items;
}

export function decodeCommerceCartSnapshot(value: unknown): CommerceCartSnapshot {
  const source = record(value, "cart");
  const items=array(source.items, "cart.items");
  if(integer(source.item_limit,"cart.item_limit",1)!==CART_COLLECTION_LIMIT||items.length>CART_COLLECTION_LIMIT)return invalid("cart.item_limit");
  return {
    items: items.map((item, index) => decodeCommerceCartItem(item, `cart.items[${index}]`)),
    version: nonEmptyText(source.cart_version, "cart.cart_version"),
  };
}

function nullableNumber(value: unknown, path: string): number | null {
  return value === null || value === undefined ? null : numberValue(value, path);
}

export function decodeCommercePreflight(value: unknown): CommerceCheckoutPreflight {
  const source = record(value, "preflight");
  return {
    ready: booleanValue(source.ready, "preflight.ready"),
    checkedAt: dateText(source.checked_at, "preflight.checked_at"),
    cartVersion: source.cart_version === null ? null : nonEmptyText(source.cart_version, "preflight.cart_version"),
    currency: nonEmptyText(source.currency, "preflight.currency"),
    subtotal: numberValue(source.subtotal, "preflight.subtotal"),
    shippingFee: numberValue(source.shipping_fee, "preflight.shipping_fee"),
    total: numberValue(source.total, "preflight.total"),
    lines: array(source.lines, "preflight.lines").map((item, index) => {
      const path = `preflight.lines[${index}]`;
      const line = record(item, path);
      return {
        key: nonEmptyText(line.line_key, `${path}.line_key`),
        productId: nonEmptyText(line.product_id, `${path}.product_id`),
        variantId: nullableText(line.variant_id, `${path}.variant_id`),
        status: enumValue(line.status, ["ready", "blocked"], `${path}.status`),
        code: nullableText(line.code, `${path}.code`),
        message: nullableText(line.message, `${path}.message`),
        quantity: integer(line.quantity, `${path}.quantity`, 1),
        unitPrice: nullableNumber(line.unit_price, `${path}.unit_price`),
        lineTotal: nullableNumber(line.line_total, `${path}.line_total`),
        priceVersion: nullableText(line.price_version, `${path}.price_version`),
        shippingFee: nullableNumber(line.shipping_fee, `${path}.shipping_fee`),
      };
    }),
  };
}

export function decodeCommerceOrderSubmissionIntent(value: unknown, path = "orderSubmissionIntent"): CommerceOrderSubmissionIntent {
  const source = record(value, path);
  return {
    idempotencyKey: nonEmptyText(source.idempotency_key, `${path}.idempotency_key`),
    sessionBindingId: nonEmptyText(source.session_binding_id, `${path}.session_binding_id`),
    status: enumValue(source.status, ["prepared", "submitted", "resolved", "consumed", "expired", "failed"], `${path}.status`),
    orderId: nullableText(source.order_id, `${path}.order_id`),
    failureCode: nullableText(source.failure_code, `${path}.failure_code`),
    expiresAt: dateText(source.expires_at, `${path}.expires_at`),
    createdAt: dateText(source.created_at, `${path}.created_at`),
    updatedAt: dateText(source.updated_at, `${path}.updated_at`),
  };
}

export function decodeCurrentCommerceOrderSubmissionIntent(value: unknown): CommerceOrderSubmissionIntent | null {
  const source = record(value, "orderSubmissionIntentRecovery");
  return source.intent === null ? null : decodeCommerceOrderSubmissionIntent(source.intent, "orderSubmissionIntentRecovery.intent");
}

function decodeOrderAddress(value: unknown, path: string): CommerceOrderAddress | null {
  if (value === null || value === undefined) return null;
  const source = record(value, path);
  return {
    recipient: nonEmptyText(source.recipient, `${path}.recipient`),
    phone: nonEmptyText(source.phone, `${path}.phone`),
    province: text(source.province, `${path}.province`),
    city: text(source.city, `${path}.city`),
    district: text(source.district, `${path}.district`),
    detail: nonEmptyText(source.detail, `${path}.detail`),
  };
}

function decodeOrderItem(value: unknown, path: string): CommerceOrderItem {
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    productId: nullableText(source.product_id, `${path}.product_id`),
    variantId: nullableText(source.variant_id, `${path}.variant_id`),
    storeId: nullableText(source.store_id, `${path}.store_id`),
    fulfillmentId: nullableText(source.fulfillment_id, `${path}.fulfillment_id`),
    productName: nonEmptyText(source.product_name, `${path}.product_name`),
    productImage: nullableText(source.product_image, `${path}.product_image`),
    sku: nullableText(source.sku, `${path}.sku`),
    variantName: nullableText(source.variant_name, `${path}.variant_name`),
    unitPrice: numberValue(source.unit_price, `${path}.unit_price`),
    quantity: integer(source.quantity, `${path}.quantity`, 1),
    customization: unknownRecord(source.customization, `${path}.customization`),
    lineTotal: numberValue(source.line_total, `${path}.line_total`),
    priceVersion: nullableText(source.price_version, `${path}.price_version`),
  };
}

function decodeFulfillment(value: unknown, path: string): CommerceOrderFulfillment {
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    orderId: nonEmptyText(source.order_id, `${path}.order_id`),
    storeId: nonEmptyText(source.store_id, `${path}.store_id`),
    storeName: nonEmptyText(source.store_name, `${path}.store_name`),
    status: enumValue(source.status, ORDER_STATUSES, `${path}.status`),
    subtotal: numberValue(source.subtotal, `${path}.subtotal`),
    trackingCarrier: nullableText(source.tracking_carrier, `${path}.tracking_carrier`),
    trackingNumber: nullableText(source.tracking_no, `${path}.tracking_no`),
    createdAt: dateText(source.created_at, `${path}.created_at`),
    updatedAt: dateText(source.updated_at, `${path}.updated_at`),
  };
}

export function decodeCommerceOrder(value: unknown, path = "order"): CommerceOrder {
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    number: nonEmptyText(source.order_no, `${path}.order_no`),
    status: enumValue(source.status, ORDER_STATUSES, `${path}.status`),
    paymentStatus: enumValue(source.payment_status, PAYMENT_STATUSES, `${path}.payment_status`),
    subtotal: numberValue(source.subtotal, `${path}.subtotal`),
    shippingFee: numberValue(source.shipping_fee, `${path}.shipping_fee`),
    discount: numberValue(source.discount, `${path}.discount`),
    total: numberValue(source.total, `${path}.total`),
    currency: nonEmptyText(source.currency, `${path}.currency`),
    note: source.note === null || source.note === undefined ? "" : text(source.note, `${path}.note`),
    address: decodeOrderAddress(source.addresses, `${path}.addresses`),
    items: array(source.order_items, `${path}.order_items`).map((item, index) => decodeOrderItem(item, `${path}.order_items[${index}]`)),
    fulfillments: source.order_fulfillments === undefined
      ? []
      : array(source.order_fulfillments, `${path}.order_fulfillments`)
          .map((item, index) => decodeFulfillment(item, `${path}.order_fulfillments[${index}]`)),
    trackingCarrier: nullableText(source.tracking_carrier, `${path}.tracking_carrier`),
    trackingNumber: nullableText(source.tracking_no, `${path}.tracking_no`),
    createdAt: dateText(source.created_at, `${path}.created_at`),
    updatedAt: dateText(source.updated_at, `${path}.updated_at`),
    paidAt: nullableDateText(source.paid_at, `${path}.paid_at`),
    processingAt: nullableDateText(source.processing_at, `${path}.processing_at`),
    shippedAt: nullableDateText(source.shipped_at, `${path}.shipped_at`),
    completedAt: nullableDateText(source.completed_at, `${path}.completed_at`),
    cancelledAt: nullableDateText(source.cancelled_at, `${path}.cancelled_at`),
    refundedAt: nullableDateText(source.refunded_at, `${path}.refunded_at`),
    paymentDueAt: nullableDateText(source.payment_due_at, `${path}.payment_due_at`),
    expiredAt: nullableDateText(source.expired_at, `${path}.expired_at`),
  };
}

export function decodeCommerceOrderSummary(value: unknown, path = "orderSummary"): CommerceOrderSummary {
  const source = record(value, path);
  const id = nonEmptyText(source.id, `${path}.id`).toLowerCase();
  if (!UUID.test(id)) invalid(`${path}.id`);
  const firstItem = source.first_item === null
    ? null
    : (() => {
        const item = record(source.first_item, `${path}.first_item`);
        return {
          productName: nonEmptyText(item.product_name, `${path}.first_item.product_name`),
          productImage: nullableText(item.product_image, `${path}.first_item.product_image`),
        };
      })();
  return {
    id,
    number: nonEmptyText(source.order_no, `${path}.order_no`),
    status: enumValue(source.status, ORDER_STATUSES, `${path}.status`),
    paymentStatus: enumValue(source.payment_status, PAYMENT_STATUSES, `${path}.payment_status`),
    total: numberValue(source.total, `${path}.total`),
    currency: nonEmptyText(source.currency, `${path}.currency`),
    itemCount: integer(source.item_count, `${path}.item_count`),
    firstItem,
    createdAt: dateText(source.created_at, `${path}.created_at`),
    updatedAt: dateText(source.updated_at, `${path}.updated_at`),
  };
}

export function decodeCommerceOrderPage(value: unknown): CommerceOrderPage {
  const source = record(value, "orders");
  const items = array(source.items, "orders.items");
  if (items.length > 50) invalid("orders.items");
  const nextCursor = source.next_cursor === undefined ? null : nullableText(source.next_cursor, "orders.next_cursor");
  if (booleanValue(source.has_more, "orders.has_more") !== Boolean(nextCursor)) invalid("orders.has_more");
  const counts = source.counts === undefined ? undefined : (() => {
    const value = record(source.counts, "orders.counts");
    return Object.fromEntries((["all", "pending_payment", "pending_shipment", "pending_receipt", "completed"] as const)
      .map(bucket => [bucket, integer(value[bucket], `orders.counts.${bucket}`)])) as Record<CommerceOrderBucket, number>;
  })();
  return {
    items: items.map((item, index) => decodeCommerceOrderSummary(item, `orders.items[${index}]`)),
    nextCursor,
    ...(counts ? { counts } : {}),
    ...(source.filtered === true ? { filtered: true } : {}),
  };
}

/** Buyer receipt confirmation answers with the fulfilment the server just completed. */
export function decodeReceiptConfirmation(value: unknown, fulfillmentId: string): void {
  const source = record(value, "fulfillment");
  if (source.id !== fulfillmentId) invalid("fulfillment.id");
  if (source.status !== "completed") invalid("fulfillment.status");
}

export function decodeMutationResult(value: unknown): void {
  const source = record(value, "mutation");
  if (source.ok !== true) invalid("mutation.ok");
}
