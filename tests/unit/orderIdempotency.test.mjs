import { describe, expect, it } from "vitest";

import {
  findLocalIdempotentOrder,
  findLocalIdempotentOrderAction,
  normalizeOrderActionIdempotencyError,
  normalizeOrderIdempotencyError,
  orderActionRequestFingerprint,
  orderRequestFingerprint,
  requireOrderActionIdempotencyKey,
  requireOrderIdempotencyKey,
} from "../../server/services/order-idempotency.mjs";

const idempotencyKey = "11111111-1111-4111-8111-111111111111";
const baseRequest = {
  addressId: "address-1",
  items: [{
    product_id: "product-1",
    variant_id: "variant-1",
    quantity: 2,
    expected_price_version:"22222222-2222-4222-8222-222222222222",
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
    const changedPriceVersion = orderRequestFingerprint({
      ...baseRequest,
      items:[{ ...baseRequest.items[0], expected_price_version:"33333333-3333-4333-8333-333333333333" }],
    });

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(reorderedObject).toBe(first);
    expect(changedQuantity).not.toBe(first);
    expect(changedPriceVersion).not.toBe(first);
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

  it("maps stale server price versions to a recoverable checkout conflict", () => {
    const error = normalizeOrderIdempotencyError(
      new Error("database: CHECKOUT_PRICE_CHANGED"),
    );
    expect(error).toMatchObject({
      statusCode:409,
      code:"CHECKOUT_PRICE_CHANGED",
      expose:true,
    });
    expect(error.message).toBe("商品价格已变化，请重新确认结算信息");
  });

  it("validates and fingerprints platform/store action attempts", () => {
    expect(requireOrderActionIdempotencyKey(idempotencyKey.toUpperCase())).toBe(
      idempotencyKey,
    );
    expect(() => requireOrderActionIdempotencyKey("action-key")).toThrow(
      "订单操作标识无效，请刷新页面后重试",
    );

    const first = orderActionRequestFingerprint({
      scope: "platform_order",
      targetId: "order-1",
      action: "ship",
      note: "已发货",
      trackingCarrier: "顺丰",
      trackingNo: "SF12345",
    });
    const changed = orderActionRequestFingerprint({
      scope: "platform_order",
      targetId: "order-1",
      action: "ship",
      note: "已发货",
      trackingCarrier: "顺丰",
      trackingNo: "SF54321",
    });

    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(changed).not.toBe(first);
  });

  it("replays a local action only when actor, key, and fingerprint match", () => {
    const fingerprint = orderActionRequestFingerprint({
      scope: "store_fulfillment",
      targetId: "fulfillment-1",
      storeId: "store-1",
      action: "start_processing",
    });
    const record = {
      actor_id: "merchant-1",
      idempotency_key: idempotencyKey,
      request_fingerprint: fingerprint,
      fulfillment_id: "fulfillment-1",
    };

    expect(findLocalIdempotentOrderAction(
      [record],
      "merchant-1",
      idempotencyKey,
      fingerprint,
    )).toBe(record);
    expect(findLocalIdempotentOrderAction(
      [record],
      "merchant-2",
      idempotencyKey,
      fingerprint,
    )).toBeNull();
    expect(() => findLocalIdempotentOrderAction(
      [record],
      "merchant-1",
      idempotencyKey,
      orderActionRequestFingerprint({
        scope: "store_fulfillment",
        targetId: "fulfillment-1",
        storeId: "store-1",
        action: "ship",
      }),
    )).toThrow("该操作标识已用于其他内容，请刷新订单后重试");
  });

  it("maps action ledger conflicts to a safe HTTP 409", () => {
    const error = normalizeOrderActionIdempotencyError(
      new Error("database: ORDER_ACTION_IDEMPOTENCY_CONFLICT"),
    );

    expect(error).toMatchObject({
      statusCode: 409,
      code: "ORDER_ACTION_IDEMPOTENCY_CONFLICT",
      expose: true,
    });
  });

  it("keeps stale state-machine actions on the existing HTTP 409 contract", () => {
    const error = normalizeOrderActionIdempotencyError(
      Object.assign(new Error("只有待生产的店铺订单可以开始生产"), {
        code: "P0001",
      }),
    );

    expect(error).toMatchObject({
      statusCode: 409,
      code: "ORDER_ACTION_STATE_CONFLICT",
      expose: true,
    });
  });
});
