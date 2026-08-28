import { describe, expect, it, vi } from "vitest";

import { createCommerceRoutes } from "../../server/api/routes/commerce-routes.ts";

const principal = {
  accountId: "90000000-0000-4000-8000-000000000001",
  subject: "consumer",
  issuer: "https://identity.example.test",
  email: null,
  displayName: "Consumer",
  avatarUrl: null,
  role: "consumer" as const,
  assuranceLevel: "aal1" as const,
  authenticationMethods: [],
};

describe("commerce route authority receipts", () => {
  it("passes opaque order cursors and bounded page sizes to the service", async () => {
    const listOrders = vi.fn().mockResolvedValue({ items: [], next_cursor: null });
    const send = vi.fn();
    const route = createCommerceRoutes({
      service: { listOrders } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn(),
      send,
    });

    const handled = await route({
      req: { method: "GET", headers: {} } as never,
      res: { setHeader: vi.fn() } as never,
      url: new URL("https://api.example.test/api/orders?cursor=opaque%2Bcursor&limit=20"),
    });

    expect(handled).toBe(true);
    expect(listOrders).toHaveBeenCalledWith(principal, "opaque+cursor", "20");
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, { items: [], next_cursor: null });
  });

  it("returns the order idempotency key and replay state as response headers", async () => {
    const key = "90000000-0000-4000-8000-000000000002";
    const createOrder = vi.fn().mockResolvedValue({ status: 201, item: { id: "order-1" }, replayed: false });
    const send = vi.fn();
    const setHeader = vi.fn();
    const route = createCommerceRoutes({
      service: { createOrder } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn().mockResolvedValue({ expected_cart_version: "90000000-0000-4000-8000-000000000003" }),
      send,
    });

    const handled = await route({
      req: { method: "POST", headers: { "idempotency-key": key } } as never,
      res: { setHeader } as never,
      url: new URL("https://api.example.test/api/orders"),
    });

    expect(handled).toBe(true);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key", key);
    expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed", "false");
    expect(send).toHaveBeenCalledWith(expect.anything(), 201, { id: "order-1" });
  });

  it("routes idempotency recovery before the generic order detail route", async () => {
    const key = "90000000-0000-4000-8000-000000000004";
    const getOrderByIdempotencyKey = vi.fn().mockResolvedValue({ id: "order-1" });
    const getOrder = vi.fn();
    const send = vi.fn();
    const route = createCommerceRoutes({
      service: { getOrderByIdempotencyKey, getOrder } as never,
      authenticate: vi.fn().mockResolvedValue(principal),
      readJsonBody: vi.fn(),
      send,
    });

    const handled = await route({
      req: { method: "GET", headers: {} } as never,
      res: { setHeader: vi.fn() } as never,
      url: new URL(`https://api.example.test/api/orders/by-idempotency/${key}`),
    });

    expect(handled).toBe(true);
    expect(getOrderByIdempotencyKey).toHaveBeenCalledWith(principal, key);
    expect(getOrder).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(expect.anything(), 200, { id: "order-1" });
  });
});
