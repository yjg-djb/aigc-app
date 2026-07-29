import { describe, expect, it } from "vitest";
import { createOrderService } from "../../server/orchestration/order-service.mjs";
import {
  createMemoryCartRepository,
  createMemoryCreationRepository,
  createMemoryOrderRepository,
} from "../../server/storage/memory/repositories.mjs";
import { createOrderRepository } from "../../server/storage/order-repository.mjs";

const idempotencyKey = "f4a04a9b-6728-4f34-977f-259be94d8956";

describe("in-memory repository contracts", () => {
  it("isolates creations and cart records by account", () => {
    const creations = createMemoryCreationRepository();
    const cart = createMemoryCartRepository();
    creations.save({ id:"creation-a", user_id:"user-a" });
    cart.upsert({ id:"cart-a", user_id:"user-a", product_id:"product-1", variant_id:null });

    expect(creations.listByUser("user-a")).toHaveLength(1);
    expect(creations.listByUser("user-b")).toEqual([]);
    expect(cart.listByUser("user-a")).toHaveLength(1);
    expect(cart.listByUser("user-b")).toEqual([]);
  });

  it("creates a priced pending order once and rejects conflicting idempotency reuse", async () => {
    let sequence = 0;
    const repository = createMemoryOrderRepository({
      createId: () => `id-${++sequence}`,
      now: () => "2026-07-28T00:00:00.000Z",
      orderNumber: () => "OD-1",
      products: [{ id:"product-1", name:"戒指", sku:"RING", base_price:100, status:"active", store_id:"store-1" }],
      variants: [{ id:"variant-1", product_id:"product-1", name:"银色", sku:"RING-S", price:120, stock:3 }],
      stores: [{ id:"store-1", name:"测试店铺" }],
    });
    const service = createOrderService({ orderRepository:repository });
    const input = { items:[{ product_id:"product-1", variant_id:"variant-1", quantity:2 }] };

    const first = await service.submit("user-a", input, idempotencyKey);
    const retry = await service.submit("user-a", input, idempotencyKey);

    expect(first.status).toBe(201);
    expect(first.item.total).toBe(240);
    expect(first.item.status).toBe("pending_payment");
    expect(first.item.payment_status).toBe("unpaid");
    expect(retry.status).toBe(200);
    expect(retry.item.id).toBe(first.item.id);
    expect(repository.inventory()[0].stock).toBe(1);
    expect(repository.listByUser("user-b")).toEqual([]);
    await expect(service.submit("user-a", {
      items:[{ product_id:"product-1", variant_id:"variant-1", quantity:1 }],
    }, idempotencyKey)).rejects.toMatchObject({ statusCode:409 });
  });

  it("maps a Supabase idempotency fingerprint conflict to HTTP 409", async () => {
    const repository = createOrderRepository({
      createId: () => "unused",
      databaseConfigured: true,
      now: () => "2026-07-29T00:00:00.000Z",
      orderNumber: () => "unused",
      readLocalDb: async () => ({}),
      supabaseRequest: async () => {
        throw Object.assign(new Error("该幂等键已用于不同的订单请求"), { statusCode:400 });
      },
      withLocalOrderLock: async () => {},
      writeLocalDb: async () => {},
    });

    await expect(repository.createPending({
      userId:"user-a",
      input:{ items:[] },
      idempotencyKey,
      idempotencyFingerprint:"fingerprint",
    })).rejects.toMatchObject({ statusCode:409 });
  });
});
