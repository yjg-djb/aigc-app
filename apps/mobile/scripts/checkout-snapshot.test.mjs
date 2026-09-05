import assert from "node:assert/strict";
import test from "node:test";
import { captureCommerceSnapshot, checkoutMoneyMinor } from "../src/shared/commerce/commerceSnapshot.ts";
import { createCheckoutSnapshot, assertCheckoutPreflight, assertAuthoritativeOrder } from "../src/features/commerce/checkoutModel.ts";

function fixtures() {
  const address = { id: "synthetic-address", recipient: "synthetic", phone: "00000000000", province: "", city: "", district: "", detail: "synthetic", isDefault: false, createdAt: "synthetic", updatedAt: "synthetic" };
  const item = { id: "synthetic-line", productId: "synthetic-product", variantId: null, quantity: 3,
    customization: { design: { colors: ["red", "blue"] } }, product: { id: "synthetic-product", name: "synthetic", coverUrl: null, basePrice: 0.1, currency: "CNY", priceVersion: "synthetic-price" }, createdAt: "synthetic", updatedAt: "synthetic" };
  const cart = { version: "synthetic-cart", items: [item] }, snapshot = createCheckoutSnapshot(cart, address, new Set([item.id]));
  const preflight = { ready: true, cartVersion: cart.version, currency: "CNY", checkedAt: "synthetic", subtotal: 0.1 * 3, shippingFee: 1.2, total: 1.5,
    lines: [{ key: "synthetic-line", productId: item.productId, variantId: null, status: "ready", code: null, message: null, quantity: 3, unitPrice: 0.1, lineTotal: 0.1 * 3, priceVersion: item.product.priceVersion, shippingFee: 1.2 }] };
  return { address, item, cart, snapshot, preflight };
}

test("checkout captures and freezes nested selected content without freezing its source", () => {
  const { address, item, cart, snapshot } = fixtures();
  address.detail = "later edit"; item.customization.design.colors.push("green"); item.quantity = 9; item.product.priceVersion = "later-price"; cart.items.length = 0;
  assert.equal(snapshot.address.detail, "synthetic"); assert.equal(snapshot.input.items[0].quantity, 3);
  assert.deepEqual(snapshot.input.items[0].customization.design.colors, ["red", "blue"]);
  assert.equal(snapshot.cartItems[0].product.priceVersion, "synthetic-price"); assert.equal(snapshot.cartItems.length, 1);
  assert.throws(() => { snapshot.input.items[0].quantity = 99; }, TypeError);
  assert.throws(() => snapshot.input.items[0].customization.design.colors.push("mutated"), TypeError);
  assert.equal(Object.isFrozen(item), false);
});

for (const [label, value] of [["undefined", { x: undefined }], ["NaN", { x: NaN }], ["infinite", { x: Infinity }], ["function", { x() {} }],
  ["bigint", { x: 1n }], ["date", { x: new Date() }], ["map", { x: new Map() }], ["symbol", { [Symbol("x")]: 1 }], ["sparse array", { x: new Array(2) }]]) {
  test(`snapshot rejects ${label} instead of silently changing the wire payload`, () => assert.throws(() => captureCommerceSnapshot(value), { code: "CHECKOUT_SNAPSHOT_INVALID" }));
}

test("cyclic, excessive and accessor-backed snapshots fail before invoking user code", () => {
  const cyclic = {}; cyclic.self = cyclic;
  let calls = 0; const getter = { get x() { calls++; return "changed"; } };
  let deep = {}; for (let index = 0; index < 34; index++) deep = { child: deep };
  for (const value of [cyclic, getter, deep, { huge: "x".repeat(256_001) }, { many: Array(20_001).fill(0) }]) {
    assert.throws(() => captureCommerceSnapshot(value), { code: "CHECKOUT_SNAPSHOT_INVALID" });
  }
  assert.equal(calls, 0);
});

test("shared subobjects can be captured without being mistaken for cycles", () => {
  const part = { design: ["red"] }, captured = captureCommerceSnapshot({ first: part, second: part });
  part.design.push("blue"); assert.deepEqual(captured, { first: { design: ["red"] }, second: { design: ["red"] } });
});

test("ready preflight reconciles each price, quantity, shipping fee and total in minor units", () => {
  const { snapshot, preflight } = fixtures(); assert.doesNotThrow(() => assertCheckoutPreflight(snapshot, preflight));
  assert.equal(checkoutMoneyMinor(0.1 * 3), 30); assert.equal(checkoutMoneyMinor(0.001), null); assert.equal(checkoutMoneyMinor(-1), null);
});

for (const [label, change] of [["missing unit price", { unitPrice: null }], ["negative unit price", { unitPrice: -0.1 }],
  ["fractional minor units", { unitPrice: 0.001 }], ["line multiplication", { lineTotal: 0.4 }], ["missing shipping", { shippingFee: null }], ["negative shipping", { shippingFee: -1 }]]) {
  test(`ready preflight rejects ${label}`, () => {
    const { snapshot, preflight } = fixtures();
    assert.throws(() => assertCheckoutPreflight(snapshot, { ...preflight, lines: [{ ...preflight.lines[0], ...change }] }), { code: "CHECKOUT_PREFLIGHT_AMOUNT_MISMATCH" });
  });
}

for (const change of [{ subtotal: 0.4 }, { shippingFee: 1 }, { total: 1.6 }, { total: Infinity }]) {
  test(`ready preflight rejects inconsistent totals ${JSON.stringify(change)}`, () => {
    const { snapshot, preflight } = fixtures();
    assert.throws(() => assertCheckoutPreflight(snapshot, { ...preflight, ...change }), { code: "CHECKOUT_PREFLIGHT_AMOUNT_MISMATCH" });
  });
}

test("duplicate selected lines cannot reuse a single matching preflight row", () => {
  const { snapshot, preflight } = fixtures();
  const duplicate = { ...snapshot, input: { ...snapshot.input, items: [snapshot.input.items[0], snapshot.input.items[0]] } };
  assert.throws(() => assertCheckoutPreflight(duplicate, { ...preflight, lines: [preflight.lines[0], preflight.lines[0]] }), { code: "CHECKOUT_DUPLICATE_LINE" });
});

test("a blocked preflight may omit prices without becoming ready", () => {
  const { snapshot, preflight } = fixtures(); const blocked = { ...preflight, ready: false, lines: [{ ...preflight.lines[0], status: "blocked", unitPrice: null, lineTotal: null }] };
  assert.doesNotThrow(() => assertCheckoutPreflight(snapshot, blocked)); assert.equal(blocked.ready, false);
});

test("authoritative order must match preflight line prices and submitted note, even when receipt and GET agree", () => {
  const { snapshot, preflight } = fixtures(), time = "2026-09-06T00:00:00.000Z";
  const order = { id: "synthetic-order", number: "synthetic", status: "pending_payment", paymentStatus: "unpaid", createdAt: time, updatedAt: time,
    subtotal: 0.3, shippingFee: 1.2, total: 1.5, discount: 0, currency: "CNY", note: "", address: snapshot.address, paymentDueAt: null, fulfillments: [],
    items: [{ id: "synthetic-line", productId: "synthetic-product", variantId: null, quantity: 3, priceVersion: "synthetic-price",
      customization: snapshot.input.items[0].customization, unitPrice: 0.1, lineTotal: 0.3 }] };
  assert.doesNotThrow(() => assertAuthoritativeOrder(snapshot, preflight, order, order));
  for (const changed of [{ ...order, note: "unrequested" }, { ...order, discount: 1 },
    { ...order, items: [{ ...order.items[0], unitPrice: 0.2 }] }, { ...order, items: [{ ...order.items[0], lineTotal: 0.4 }] }]) {
    assert.throws(() => assertAuthoritativeOrder(snapshot, preflight, changed, changed), { code: "CHECKOUT_ORDER_AUTHORITY_MISMATCH" });
  }
});
