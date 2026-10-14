import { beforeEach, describe, expect, it, vi } from "vitest";

const { request } = vi.hoisted(() => ({ request: vi.fn<(path: string, init?: RequestInit) => Promise<unknown>>() }));
vi.mock("../../../src/app/services/httpClient", async importOriginal => ({
  ...await importOriginal<typeof import("../../../src/app/services/httpClient")>(), apiRequest: request,
}));

// Presentation's type-only session import also brings Expo's ambient environment
// into TypeScript. Keep this cross-client suite in the existing mobile harness.
import { getAdminOrder, getOrder, listAdminOrders } from "../../../src/app/features/orders/api";
import { decodeMerchantDetail, normalizeMerchantCommand } from "../../../src/app/features/orders/merchantOrderContract";
import type { ApiOrder, ApiOrderFulfillment } from "../../../src/app/features/orders/types";
import { decodeCommerceOrder, decodeCommerceOrderPage } from "../src/shared/commerce/commerceDecoder.ts";
import { commerceOrderStatusLabel, matchesCommerceOrderFilter } from "../src/shared/commerce/commercePresentation.ts";
import { decodePaymentAuthorityRead } from "../src/shared/payments/paymentDecoder.ts";
import { assertPaymentAuthorityProgress, initialPaymentConfirmationState, paymentIsSettled } from "../src/shared/payments/paymentConfirmationState.ts";
import { presentOrderPayment } from "../src/features/commerce/paymentStatusPresentation.ts";
import { zhCN } from "../src/shared/messages/zh-CN.ts";

const id = (suffix: number) => `98700000-0000-4000-8000-${String(suffix).padStart(12, "0")}`;
const createdAt = "2026-10-05T01:00:00.000Z", paidAt = "2026-10-05T01:01:00.000Z", updatedAt = "2026-10-05T02:00:00.000Z";

function fixture(kind: "full" | "partial"): ApiOrder {
  const full = kind === "full";
  const order_items = [1, 2].map(index => ({
    id: id(10 + index), product_id: id(20 + index), variant_id: id(30 + index), store_id: id(40 + index), fulfillment_id: id(50 + index),
    product_name: `已购商品 ${index}`, product_image: null, sku: `SKU-${index}`, unit_price: 100, quantity: 1,
    line_total: 100, customization: {}, price_version: id(60 + index),
  }));
  const order_fulfillments: ApiOrderFulfillment[] = [1, 2].map(index => ({
    id: id(50 + index), order_id: id(1), store_id: id(40 + index), store_name: `店铺 ${index}`,
    status: full || index === 1 ? "refunded" : "shipped", subtotal: 100,
    tracking_carrier: "合成物流", tracking_no: `TRACK-${index}`, merchant_note: "",
    created_at: createdAt, updated_at: updatedAt, shipped_at: paidAt,
    refunded_at: full || index === 1 ? updatedAt : null,
  }));
  return {
    id: id(1), order_no: "SYNTHETIC-REFUND-ORDER", status: full ? "refunded" : "shipped", payment_status: full ? "refunded" : "paid",
    subtotal: 200, shipping_fee: 0, discount: 0, total: 200, currency: "CNY", note: "",
    created_at: createdAt, updated_at: updatedAt, paid_at: paidAt, shipped_at: paidAt,
    refunded_at: full ? updatedAt : null, addresses: null, order_items, order_fulfillments,
  };
}

function summary(order: ApiOrder) {
  return { id: order.id, order_no: order.order_no, status: order.status, payment_status: order.payment_status,
    total: order.total, currency: order.currency, item_count: 2, fulfillment_count: 2,
    first_item: { product_name: "已购商品 1", product_image: null }, created_at: order.created_at, updated_at: order.updated_at };
}

function merchant(order: ApiOrder, index: number) {
  const fulfillment = order.order_fulfillments?.[index];
  if (!fulfillment) throw new Error("Fixture fulfillment is missing");
  const data = { ...fulfillment, order_items: order.order_items.filter(item => item.fulfillment_id === fulfillment.id),
    orders: { id: order.id, order_no: order.order_no, payment_status: order.payment_status, note: order.note,
      currency: order.currency, created_at: order.created_at, addresses: order.addresses } };
  return { data, decoded: decodeMerchantDetail(data, fulfillment.store_id, fulfillment.id) };
}

function authority(order: ApiOrder) {
  return decodePaymentAuthorityRead({
    order: { id: order.id, orderNo: order.order_no, status: order.status, paymentStatus: order.payment_status,
      totalMinor: 20000, currency: order.currency, paymentDueAt: "2026-10-05T03:00:00.000Z", paymentAnomaly: null },
    attempts: [{ id: id(2), orderId: order.id, provider: "alipay", providerPaymentId: "SYNTHETIC-PAID-REFERENCE",
      amountMinor: 20000, currency: "CNY", status: order.payment_status === "refunded" ? "refunded" : "partially_refunded",
      providerExpiresAt: null, failureCode: null, createdAt, updatedAt }],
    hasMoreAttempts: false, gateway: { configured: true, providers: ["alipay"] },
  });
}

const launch = { available: true, provider: "alipay", now: Date.parse(updatedAt) } as const;
const complete = { action: "complete", note: "用户已收货", tracking_carrier: "", tracking_no: "" } as const;

describe("refund order snapshots stay compatible with existing consumer, merchant and platform clients", () => {
  beforeEach(() => request.mockReset());

  it("reads a fully refunded order through the real consumer decoders and platform GET without reopening fulfillment", async () => {
    const raw = fixture("full"), mobile = decodeCommerceOrder(raw);
    const page = decodeCommerceOrderPage({ items: [summary(raw)], next_cursor: null, has_more: false });
    expect(mobile).toMatchObject({ status: "refunded", paymentStatus: "refunded", refundedAt: updatedAt });
    expect(mobile.fulfillments.map(item => item.status)).toEqual(["refunded", "refunded"]);
    expect(page.items.map(item => item.status)).toEqual(["refunded"]);
    expect(commerceOrderStatusLabel[mobile.status]).toBe("已退款");
    expect(matchesCommerceOrderFilter(mobile.status, "all")).toBe(true);
    expect(matchesCommerceOrderFilter(mobile.status, "pending_shipment")).toBe(false);
    request.mockResolvedValueOnce(raw).mockResolvedValueOnce(raw);
    await expect(getOrder(raw.id)).resolves.toMatchObject({ status: "refunded", payment_status: "refunded", refunded_at: updatedAt });
    // The platform API currently returns typed data directly; do not claim a runtime decoder there.
    await expect(getAdminOrder(raw.id)).resolves.toEqual(raw);
    expect(request.mock.calls).toEqual([[`/api/orders/${raw.id}`], [`/api/admin/orders/${raw.id}`]]);
    for (const index of [0, 1]) {
      const detail = merchant(raw, index).decoded;
      expect(detail.orders.payment_status).toBe("refunded");
      expect(() => normalizeMerchantCommand(detail, complete)).toThrow("履约状态已变化");
    }
  });

  it("keeps partial refund payment collected while the remaining shipped fulfillment awaits buyer receipt", async () => {
    const raw = fixture("partial"), mobile = decodeCommerceOrder(raw);
    expect(mobile).toMatchObject({ status: "shipped", paymentStatus: "paid", refundedAt: null, total: 200 });
    expect(mobile.fulfillments.map(item => item.status)).toEqual(["refunded", "shipped"]);
    expect(matchesCommerceOrderFilter(mobile.status, "pending_receipt")).toBe(true);
    const refunded = merchant(raw, 0).decoded, remaining = merchant(raw, 1).decoded;
    expect(() => normalizeMerchantCommand(refunded, complete)).toThrow("履约状态已变化");
    expect(() => normalizeMerchantCommand(remaining, complete)).toThrow(); // Stores no longer complete; the buyer confirms receipt.
    expect(remaining.orders.payment_status).toBe("paid");
    request.mockResolvedValueOnce(raw).mockResolvedValueOnce(raw);
    await expect(getOrder(raw.id)).resolves.toMatchObject({ status: "shipped", payment_status: "paid", order_fulfillments: [
      { status: "refunded" }, { status: "shipped" },
    ] });
    await expect(getAdminOrder(raw.id)).resolves.toEqual(raw);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("preserves the existing platform refunded filter and the original amounts in a GET-only page", async () => {
    const row = summary(fixture("full")), page = { items: [row], next_cursor: null, has_more: false };
    request.mockResolvedValueOnce(page);
    await expect(listAdminOrders("refunded", { limit: 20 })).resolves.toEqual(page);
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/admin/orders?status=refunded&limit=20");
    expect(row.total).toBe(200);
  });

  it.each(["full", "partial"] as const)("does not launch or retry payment after a %s refund even with a retained unknown intent", kind => {
    const raw = fixture(kind), mobile = decodeCommerceOrder(raw), payment = authority(raw);
    const view = presentOrderPayment(mobile, { ...initialPaymentConfirmationState, phase: "paused", authority: payment,
      reference: { orderId: raw.id, provider: "alipay", idempotencyKey: id(3) }, creationUnconfirmed: true,
      canRetryUnconfirmed: true, lastReturn: "returned" }, launch);
    expect(paymentIsSettled(payment)).toBe(true);
    expect(payment.attempts.map(attempt => attempt.status)).toEqual([kind === "full" ? "refunded" : "partially_refunded"]);
    expect(view).toMatchObject({ showPay: false, canBegin: false, canRetry: false, canObserve: false });
    expect(view.title).toBe(kind === "full" ? zhCN.paymentStatus.refundedTitle : zhCN.paymentStatus.paidTitle);
  });

  it("accepts paid-to-refunded authority, requests a stale detail refresh and rejects a later paid regression", () => {
    const previous = authority(fixture("partial")), next = authority(fixture("full"));
    expect(() => assertPaymentAuthorityProgress(previous, next)).not.toThrow();
    const view = presentOrderPayment(decodeCommerceOrder(fixture("partial")), {
      ...initialPaymentConfirmationState, phase: "settled", authority: next,
    }, launch);
    expect(view).toMatchObject({ title: zhCN.paymentStatus.refundedTitle, orderChanged: true, canRefreshOrder: true,
      showPay: false, canBegin: false, canRetry: false });
    expect(() => assertPaymentAuthorityProgress(next, previous)).toThrow(expect.objectContaining({ code: "PAYMENT_AUTHORITY_REGRESSION" }));
  });

  it("does not substitute a payment-attempt partial status for the existing order payment contract", async () => {
    const raw = fixture("partial"), invalid = { ...raw, payment_status: "partially_refunded" };
    // This guards the aggregate-field boundary: the actual attempt uses partially_refunded above.
    expect(() => decodeCommerceOrder(invalid)).toThrow(expect.objectContaining({ code: "INVALID_COMMERCE_API_RESPONSE" }));
    const detail = merchant(raw, 1).data;
    expect(() => decodeMerchantDetail({ ...detail, orders: { ...detail.orders, payment_status: "partially_refunded" } }, detail.store_id, detail.id)).toThrow();
    const payment = authority(raw);
    expect(() => decodePaymentAuthorityRead({ ...payment, order: { ...payment.order, paymentStatus: "partially_refunded" } })).toThrow(expect.objectContaining({ code: "INVALID_PAYMENT_API_RESPONSE" }));
    request.mockResolvedValueOnce(invalid);
    await expect(getOrder(raw.id)).rejects.toThrow("支付状态回执无效");
  });
});
