import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { commerceFingerprint, normalizeCheckoutInput } from "../../server/context/commerce.ts";
import { createMemoryCommerceRepository } from "../../server/storage/memory/commerce-repository.ts";
const productId = "83000000-0000-4000-8000-000000000001", variantId = "85000000-0000-4000-8000-000000000001";
const price = "86000000-0000-4000-8000-000000000001", user = "81000000-0000-4000-8000-000000000001", other = "81000000-0000-4000-8000-000000000002", store = "82000000-0000-4000-8000-000000000001";
const fixture = () => createMemoryCommerceRepository({ stores: [{ id: store, owner_id: other, name: "Store", status: "active" }], products: [{ id: productId, store_id: store, name: "Product", base_price: 10, price_version: price, shipping_fee: 2, status: "active", variants: [{ id: variantId, name: "M", price: 12, price_version: price, stock: 3 }] }] });
let repository: ReturnType<typeof fixture>, addressId: string;
const body = () => ({ source: "direct", expected_cart_version: null, address_id: addressId, items: [{ product_id: productId, variant_id: variantId, quantity: 1, expected_price_version: price, customization: {} }] });
beforeEach(async () => { repository = fixture(); addressId = (await repository.createAddress(user, { recipient: "Buyer", phone: "13800000000", province: "", city: "", district: "", detail: "Test Road", isDefault: true }, randomUUID(), "address")).item.id; });
describe("direct purchase", () => {
  it("creates and replays a single SKU order with an empty cart", async () => {
    const input = normalizeCheckoutInput(body()), before = await repository.listCart(user), key = randomUUID();
    expect(await repository.preflight(user, input)).toMatchObject({ ready: true, cart_version: null, subtotal: 12, shipping_fee: 2, total: 14 });
    const created = await repository.createOrder(user, input, key, commerceFingerprint(input));
    expect(created.item.order_items).toHaveLength(1); expect(created.item.total).toBe(14);
    expect((await repository.createOrder(user, input, key, commerceFingerprint(input))).item.id).toBe(created.item.id);
    expect(await repository.listCart(user)).toEqual(before);
  });
  it("preserves a customized same-SKU cart row, quantity and version", async () => {
    const cart = { productId, variantId, quantity: 2, customization: { design: "keep" }, expectedUpdatedAt: null };
    await repository.addCart(user, cart, randomUUID(), commerceFingerprint(cart));
    const before = await repository.listCart(user), input = normalizeCheckoutInput(body());
    const order = await repository.createOrder(user, input, randomUUID(), commerceFingerprint(input));
    expect(order.item.order_items[0]).toMatchObject({ quantity: 1, customization: {} });
    const after = await repository.listCart(user);
    expect(after.version).toBe(before.version);
    expect(after.items).toEqual([{ ...before.items[0]!, products: { ...before.items[0]!.products!, stock: 2 } }]);
  });
  it("rechecks price, stock and address ownership", async () => {
    const input = normalizeCheckoutInput(body());
    await expect(repository.preflight(user, { ...input, items: [{ ...input.items[0]!, expected_price_version: randomUUID() }] })).rejects.toMatchObject({ code: "CHECKOUT_PRICE_CHANGED" });
    await expect(repository.preflight(user, { ...input, items: [{ ...input.items[0]!, quantity: 4 }] })).rejects.toMatchObject({ code: "CHECKOUT_STOCK_SHORTAGE" });
    await expect(repository.createOrder(other, input, randomUUID(), commerceFingerprint(input))).rejects.toMatchObject({ code: "ADDRESS_NOT_FOUND" });
    expect((await repository.listOrders(user, null, 20)).items).toHaveLength(0);
  });
  it("persists direct source through submission recovery and rejects reusing the key for cart checkout", async () => {
    const input = normalizeCheckoutInput(body()), key = randomUUID(), session = randomUUID();
    await repository.prepareOrderSubmissionIntent(user, session, input, key, commerceFingerprint(input));
    const recovered = await repository.beginOrderSubmissionIntent(user, session, key);
    expect(recovered.checkout).toEqual(input);
    const created = await repository.createOrder(user, recovered.checkout!, key, recovered.request_fingerprint);
    const cartInput = { ...input, source: undefined, expectedCartVersion: (await repository.listCart(user)).version };
    await expect(repository.createOrder(user, cartInput, key, commerceFingerprint(cartInput))).rejects.toMatchObject({ code: "ORDER_IDEMPOTENCY_CONFLICT" });
    expect(created.item.payment_status).toBe("unpaid");
  });
  it("rejects direct purchases with cart versions, extra lines, designs or no address", () => {
    for (const invalid of [{ ...body(), expected_cart_version: randomUUID() }, { ...body(), address_id: null }, { ...body(), items: [{ ...body().items[0], customization: { design: "x" } }] }, { ...body(), items: [...body().items, { ...body().items[0], variant_id: randomUUID() }] }]) {
      expect(() => normalizeCheckoutInput(invalid)).toThrowError(expect.objectContaining({ code: "DIRECT_CHECKOUT_INVALID" }));
    }
    expect(() => normalizeCheckoutInput({ ...body(), source: undefined })).toThrow();
    expect(() => normalizeCheckoutInput({ ...body(), source: "unknown" })).toThrowError(expect.objectContaining({ code: "CHECKOUT_SOURCE_INVALID" }));
  });
});
