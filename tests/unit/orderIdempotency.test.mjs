import { describe, expect, it } from "vitest";

import {
  findLocalIdempotentOrder,
  normalizeOrderIdempotencyError,
  orderRequestFingerprint,
  requireOrderIdempotencyKey,
} from "../../server/services/order-idempotency.mjs";

const idempotencyKey = "11111111-1111-4111-8111-111111111111";
const baseRequest = {
  addressId: "address-1",
  items: [{
    product_id: "product-1",
    variant_id: "variant-1",
    quantity: 2,
    customization: { size: "M", color: "蓝色" },
  }],
  note: "支付偏好：微信支付",
};

describe("order idempotency", () => {
  it("accepts only UUID v4 checkout keys", () => {
    expect(requireOrderIdempotencyKey(idempotencyKey.toUpperCase())).toBe(idempotencyKey);
    expect(() => requireOrderIdempotencyKey("reused-order-key")).toThrow(
      "订单提交标识无效，请返回结算页后重试",
    );
  });

  it("builds a stable fingerprint while detecting checkout changes", () => {
    const first = orderRequestFingerprint(baseRequest);
    const reorderedObject = orderRequestFingerprint({
      ...baseRequest,
      items: [{
        ...baseRequest.items[0],
        customization: { color: "蓝色", size: "M" },
      }],
    });
    const changedQuantity = orderRequestFingerprint({
      ...baseRequest,
      items: [{ ...baseRequest.items[0], quantity: 3 }],
    });

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(reorderedObject).toBe(first);
    expect(changedQuantity).not.toBe(first);
  });

  it("returns the original local order only for the same request", () => {
    const fingerprint = orderRequestFingerprint(baseRequest);
    const order = {
      id: "order-original",
      user_id: "user-1",
      idempotency_key: idempotencyKey,
      checkout_request_fingerprint: fingerprint,
    };

    expect(findLocalIdempotentOrder(
      [order],
      "user-1",
      idempotencyKey,
      fingerprint,
    )).toBe(order);
    expect(findLocalIdempotentOrder(
      [order],
      "user-2",
      idempotencyKey,
      fingerprint,
    )).toBeNull();
    expect(() => findLocalIdempotentOrder(
      [order],
      "user-1",
      idempotencyKey,
      orderRequestFingerprint({ ...baseRequest, addressId: "address-2" }),
    )).toThrow("本次结算内容已经变化，请返回购物车重新结算");
  });

  it("maps the database conflict to a safe HTTP 409 error", () => {
    const error = normalizeOrderIdempotencyError(
      new Error("database: ORDER_IDEMPOTENCY_CONFLICT"),
    );

    expect(error).toMatchObject({
      statusCode: 409,
      code: "ORDER_IDEMPOTENCY_CONFLICT",
      expose: true,
    });
  });
});
