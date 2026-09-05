import assert from "node:assert/strict";
import test from "node:test";
import { decodeCommerceOrder } from "../src/shared/commerce/commerceDecoder.ts";
import { createCommerceRepository } from "../src/shared/commerce/commerceRepository.ts";
import { assertAuthoritativeOrder, assertRecoveredAuthoritativeOrder } from "../src/features/commerce/checkoutModel.ts";

const uuid = n => `80000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const time = "2026-09-06T00:00:00.000Z", later = "2026-09-06T00:01:00.000Z", key = uuid(2);
const wire = { id: uuid(1), order_no: "SYNTHETIC-ORDER", status: "pending_payment", payment_status: "unpaid",
  subtotal: 188, shipping_fee: 0, discount: 0, total: 188, currency: "CNY", note: "",
  addresses: { recipient: "synthetic", phone: "00000000000", province: "", city: "", district: "", detail: "synthetic" },
  order_items: [{ id: uuid(3), product_id: uuid(4), variant_id: null, store_id: uuid(5), fulfillment_id: uuid(6), product_name: "synthetic",
    product_image: null, sku: "synthetic", unit_price: 188, quantity: 1, customization: { color: "red", design: { x: 1, y: 2 } }, line_total: 188, price_version: uuid(7) }],
  order_fulfillments: [{ id: uuid(6), order_id: uuid(1), store_id: uuid(5), store_name: "synthetic", status: "pending_payment", subtotal: 188,
    tracking_carrier: null, tracking_no: null, created_at: time, updated_at: time }],
  tracking_carrier: null, tracking_no: null, created_at: time, updated_at: time,
  paid_at: null, processing_at: null, shipped_at: null, completed_at: null, cancelled_at: null, refunded_at: null };
const order = decodeCommerceOrder(wire);
const input = { addressId: uuid(8), expectedCartVersion: uuid(9), items: [{ productId: uuid(4), variantId: null, quantity: 1, expectedPriceVersion: uuid(7), customization: wire.order_items[0].customization }] };
const snapshot = { address: { ...order.address, id: uuid(8), isDefault: false, createdAt: time, updatedAt: time }, input, cartVersion: uuid(9), cartItems: [] };
const preflight = { ready: true, subtotal: 188, shippingFee: 0, total: 188, currency: "CNY",
  lines: [{ productId: uuid(4), variantId: null, unitPrice: 188, lineTotal: 188 }] };
const progressed = (status, paymentStatus) => ({ ...order, status, paymentStatus, updatedAt: later });

for (const [status, paymentStatus] of [["paid", "paid"], ["processing", "paid"], ["shipped", "paid"], ["completed", "paid"], ["cancelled", "unpaid"], ["cancelled", "paid"], ["refunded", "refunded"]]) {
  test(`checkout recovery accepts current ${status}/${paymentStatus} without recreating an order`, async () => {
    const data = { ...wire, status, payment_status: paymentStatus, updated_at: later };
    const requests = [];
    const repository = createCommerceRepository({ async requestWithMetadata(path, options) {
      requests.push({ path, options });
      return { data, status: 200, idempotencyKey: key, idempotencyReplayed: true, clientRequestId: "synthetic", requestId: "synthetic", traceId: null };
    } });
    for (const receipt of [await repository.commitOrderSubmissionIntent(key, uuid(10)), await repository.createOrderWithReceipt(input, key)]) {
      assert.equal(receipt.replayed, true); assert.equal(receipt.order.status, status);
      assert.doesNotThrow(() => assertRecoveredAuthoritativeOrder(receipt.order, decodeCommerceOrder(data)));
    }
    assert.equal(requests.length, 2); assert.ok(requests.every(call => call.options.idempotencyKey === key));
    assert.doesNotThrow(() => assertAuthoritativeOrder(snapshot, preflight, order, progressed(status, paymentStatus)));
  });
}

test("a fresh paid response or forged replay metadata cannot bypass first-order checks", async () => {
  for (const [status, replayed, expected] of [[201, false, "UNEXPECTED_NEW_ORDER_STATE"], [201, true, "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID"], [200, false, "COMMERCE_IDEMPOTENCY_RECEIPT_INVALID"]]) {
    const repository = createCommerceRepository({ async requestWithMetadata() { return { data: { ...wire, status: "paid", payment_status: "paid" }, status,
      idempotencyKey: key, idempotencyReplayed: replayed, clientRequestId: "synthetic", requestId: "synthetic", traceId: null }; } });
    await assert.rejects(repository.commitOrderSubmissionIntent(key, uuid(10)), { code: expected });
  }
});

for (const [name, change] of [
  ["id", { id: uuid(99) }], ["number", { number: "other" }], ["creation time", { createdAt: later }],
  ["total", { total: 189 }], ["currency", { currency: "USD" }], ["discount", { discount: 1 }], ["note", { note: "different" }],
  ["address", { address: { ...order.address, detail: "different" } }],
  ["line identity", { items: [{ ...order.items[0], id: uuid(99) }] }],
  ["customization", { items: [{ ...order.items[0], customization: { color: "blue" } }] }],
  ["unit price", { items: [{ ...order.items[0], unitPrice: 189 }] }],
  ["sku", { items: [{ ...order.items[0], sku: "other" }] }],
  ["fulfillment identity", { fulfillments: [{ ...order.fulfillments[0], id: uuid(99) }] }],
  ["older authority", { updatedAt: "2026-09-05T23:59:00.000Z" }],
]) {
  test(`progressed recovery still rejects a changed ${name}`, () => {
    const authority = { ...progressed("paid", "paid"), ...change };
    assert.throws(() => assertRecoveredAuthoritativeOrder(order, authority), { code: "CHECKOUT_RECOVERY_AUTHORITY_MISMATCH" });
    assert.throws(() => assertAuthoritativeOrder(snapshot, preflight, order, authority), { code: "CHECKOUT_ORDER_AUTHORITY_MISMATCH" });
  });
}

for (const [beforeStatus, beforePayment, afterStatus, afterPayment] of [
  ["paid", "paid", "pending_payment", "unpaid"], ["shipped", "paid", "processing", "paid"],
  ["completed", "paid", "paid", "paid"], ["cancelled", "unpaid", "paid", "paid"],
  ["refunded", "refunded", "completed", "paid"], ["cancelled", "paid", "cancelled", "unpaid"],
  ["pending_payment", "unpaid", "pending_payment", "paid"], ["pending_payment", "unpaid", "completed", "unpaid"],
]) {
  test(`recovery rejects regression or inconsistent ${afterStatus}/${afterPayment} from ${beforeStatus}/${beforePayment}`, () => {
    assert.throws(() => assertRecoveredAuthoritativeOrder(progressed(beforeStatus, beforePayment), progressed(afterStatus, afterPayment)), { code: "CHECKOUT_RECOVERY_AUTHORITY_MISMATCH" });
  });
}

test("renewed display URLs, object key order and legitimate delivery changes are not purchase mutations", () => {
  const authority = { ...progressed("shipped", "paid"), trackingCarrier: "synthetic", trackingNumber: "synthetic",
    items: [{ ...order.items[0], productImage: "https://synthetic.invalid/renewed", customization: { design: { y: 2, x: 1 }, color: "red" } }],
    address: Object.fromEntries(Object.entries(order.address).reverse()),
    fulfillments: [{ ...order.fulfillments[0], status: "shipped", updatedAt: later, trackingNumber: "synthetic" }] };
  assert.doesNotThrow(() => assertRecoveredAuthoritativeOrder(order, authority));
});

test("an internally consistent receipt cannot replace the user's selected customization", () => {
  const changed = { ...progressed("paid", "paid"), items: [{ ...order.items[0], customization: {} }] };
  assert.throws(() => assertAuthoritativeOrder(snapshot, preflight, changed, changed), { code: "CHECKOUT_ORDER_AUTHORITY_MISMATCH" });
});

test("an unchanged aggregate order cannot hide an individual fulfillment regression", () => {
  const receipt = { ...progressed("processing", "paid"), fulfillments: [{ ...order.fulfillments[0], status: "shipped", updatedAt: later }] };
  const regressed = { ...receipt, fulfillments: [{ ...receipt.fulfillments[0], status: "processing" }] };
  const older = { ...receipt, fulfillments: [{ ...receipt.fulfillments[0], updatedAt: time }] };
  for (const authority of [regressed, older]) assert.throws(() => assertRecoveredAuthoritativeOrder(receipt, authority), { code: "CHECKOUT_RECOVERY_AUTHORITY_MISMATCH" });
});
