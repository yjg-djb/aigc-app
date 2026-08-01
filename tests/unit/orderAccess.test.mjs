import { describe, expect, it } from "vitest";

import {
  buildOwnedOrderQuery,
  findOwnedLocalOrder,
  privateOrderNotFoundError,
  requireOrderResourceId,
  sanitizeConsumerOrder,
} from "../../server/services/order-access.mjs";

const orderId = "11111111-1111-4111-8111-111111111111";

describe("private order access", () => {
  it("accepts only opaque UUID resource identifiers", () => {
    expect(requireOrderResourceId(orderId.toUpperCase())).toBe(orderId);
    expect(() => requireOrderResourceId("#IDO-2026-001")).toThrow("订单标识无效");
    expect(() => requireOrderResourceId("../other-order")).toThrow("订单标识无效");
  });

  it("always scopes database reads by both order id and current user", () => {
    const query = buildOwnedOrderQuery(orderId, "user+scope@example.test");

    expect(query).toContain(`&id=eq.${orderId}`);
    expect(query).toContain("&user_id=eq.user%2Bscope%40example.test");
    expect(query).toContain("&limit=1");
    expect(query).not.toContain("admin_note");
    expect(query).not.toContain("merchant_note");
    expect(query).toContain("consumer_note");
  });

  it("does not return another local user's order", () => {
    const orders = [{ id: orderId, user_id: "user:a", order_no: "PRIVATE" }];

    expect(findOwnedLocalOrder(orders, orderId, "user:a")).toBe(orders[0]);
    expect(findOwnedLocalOrder(orders, orderId, "user:b")).toBeNull();
  });

  it("uses the same public 404 for missing and unauthorized orders", () => {
    expect(privateOrderNotFoundError()).toMatchObject({
      statusCode: 404,
      code: "ORDER_NOT_FOUND",
      expose: true,
      message: "订单不存在或无权访问",
    });
  });

  it("removes platform and merchant-only fields from local responses", () => {
    const safe = sanitizeConsumerOrder({
      id:orderId,
      admin_note:"platform only",
      status_updated_by:"admin-1",
      order_fulfillments:[{ id:"fulfillment-1", merchant_note:"merchant only", consumer_note:"buyer can see" }],
    });

    expect(safe).not.toHaveProperty("admin_note");
    expect(safe.order_fulfillments[0]).not.toHaveProperty("merchant_note");
    expect(safe.order_fulfillments[0].consumer_note).toBe("buyer can see");
  });
});
