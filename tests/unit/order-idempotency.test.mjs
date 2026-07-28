import { describe, expect, it } from "vitest";
import { orderRequestFingerprint, requireIdempotencyKey } from "../../server/context/order-idempotency.mjs";

describe("order idempotency", () => {
  it("accepts a UUID idempotency key", () => {
    expect(requireIdempotencyKey("f4a04a9b-6728-4f34-977f-259be94d8956"))
      .toBe("f4a04a9b-6728-4f34-977f-259be94d8956");
  });

  it.each([undefined, "", "short", "contains spaces in key"])("rejects invalid key %s", value => {
    expect(() => requireIdempotencyKey(value)).toThrow("提交订单需要有效的 UUID 幂等键");
  });

  it("creates the same fingerprint when object key order differs", () => {
    const first = orderRequestFingerprint({
      items: [{ product_id: "product-1", quantity: 1, customization: { size: "M", color: "blue" } }],
      addressId: "address-1",
      note: "note",
    });
    const second = orderRequestFingerprint({
      note: "note",
      addressId: "address-1",
      items: [{ customization: { color: "blue", size: "M" }, quantity: 1, product_id: "product-1" }],
    });
    expect(second).toBe(first);
  });

  it("changes the fingerprint when the order request changes", () => {
    const first = orderRequestFingerprint({ items: [{ product_id: "product-1", quantity: 1 }] });
    const second = orderRequestFingerprint({ items: [{ product_id: "product-1", quantity: 2 }] });
    expect(second).not.toBe(first);
  });
});
