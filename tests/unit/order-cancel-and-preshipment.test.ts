import { describe, expect, it } from "vitest";
import { normalizeOrderCancel } from "../../server/context/commerce.ts";
import { normalizeDraftUpdate, normalizePublication } from "../../server/context/content-community.ts";
import { createMemoryCommerceRepository } from "../../server/storage/memory/commerce-repository.ts";
import { createCommerceService } from "../../server/orchestration/commerce-service.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";

const buyer: IdentityPrincipal = {
  accountId: "10000000-0000-4000-8000-000000000001",
  subject: "sub-buyer-1",
  issuer: "https://auth.example.invalid",
  email: "buyer@example.invalid",
  displayName: "测试买家",
  avatarUrl: null,
  role: "consumer",
  assuranceLevel: "aal1",
  authenticationMethods: [],
};

const storeId = "20000000-0000-4000-8000-000000000001";
const productId = "30000000-0000-4000-8000-000000000001";
const variantId = "40000000-0000-4000-8000-000000000001";
const priceVersion = "50000000-0000-4000-8000-000000000001";

describe("Phase 1 order cancel and optional publication title", () => {
  it("normalizes order cancel input and rejects mismatched idempotency keys", () => {
    const key = "60000000-0000-4000-8000-000000000001";
    expect(normalizeOrderCancel({ idempotency_key: key, reason: "  买错了规格  " }, key)).toEqual({
      idempotencyKey: key,
      reason: "买错了规格",
    });
    expect(normalizeOrderCancel({}, key)).toEqual({ idempotencyKey: key, reason: "" });
    expect(() => normalizeOrderCancel({ idempotency_key: "60000000-0000-4000-8000-000000000002" }, key)).toThrow(/幂等键不一致/);
  });

  it("cancels an unpaid pending_payment order idempotently, restores variant stock, and rejects re-cancel with a new key", async () => {
    const repository = createMemoryCommerceRepository({
      stores: [{ id: storeId, owner_id: "10000000-0000-4000-8000-000000000099", name: "测试工坊", status: "active" }],
      products: [{
        id: productId,
        store_id: storeId,
        name: "极简白 T",
        base_price: 99,
        price_version: priceVersion,
        status: "active",
        variants: [{ id: variantId, name: "M", price: 99, price_version: priceVersion, stock: 5 }],
      }],
    });
    const service = createCommerceService(repository);
    const addr = await service.createAddress(buyer, {
      recipient: "张三",
      phone: "13800138000",
      province: "广东省",
      city: "深圳市",
      district: "南山区",
      detail: "科技园 1 号",
      isDefault: true,
    }, "70000000-0000-4000-8000-000000000001");
    const addressId = (addr.item as { id: string }).id;
    const orderKey = "70000000-0000-4000-8000-000000000002";
    const created = await service.createOrder(buyer, {
      source: "direct",
      addressId,
      expected_cart_version: null,
      items: [{ product_id: productId, variant_id: variantId, quantity: 2, expected_price_version: priceVersion, customization: {} }],
      note: "",
    }, orderKey);
    const orderId = (created.item as { id: string }).id;

    // Stock dropped from 5 -> 3; requesting 4 should fail before cancel
    await expect(service.preflight(buyer, {
      source: "direct",
      addressId,
      expected_cart_version: null,
      items: [{ product_id: productId, variant_id: variantId, quantity: 4, expected_price_version: priceVersion, customization: {} }],
    })).rejects.toThrow(/库存不足/);

    const cancelKey = "70000000-0000-4000-8000-000000000003";
    const cancelled = await service.cancelPendingOrder(buyer, orderId, { idempotency_key: cancelKey, reason: "不想买了" }, cancelKey);
    expect(cancelled.status).toBe(200);
    expect(cancelled.replayed).toBe(false);
    expect((cancelled.item as { status: string }).status).toBe("cancelled");

    // Replaying with same key returns replayed receipt
    const replayed = await service.cancelPendingOrder(buyer, orderId, { idempotency_key: cancelKey, reason: "不想买了" }, cancelKey);
    expect(replayed.replayed).toBe(true);
    expect((replayed.item as { status: string }).status).toBe("cancelled");

    // Stock restored back to 5; preflight for 5 now succeeds
    const preflightAfter = await service.preflight(buyer, {
      source: "direct",
      addressId,
      expected_cart_version: null,
      items: [{ product_id: productId, variant_id: variantId, quantity: 5, expected_price_version: priceVersion, customization: {} }],
    });
    expect(preflightAfter.ready).toBe(true);

    // Different idempotency key on already-cancelled order returns 409
    const otherKey = "70000000-0000-4000-8000-000000000004";
    await expect(service.cancelPendingOrder(buyer, orderId, { idempotency_key: otherKey }, otherKey)).rejects.toMatchObject({
      statusCode: 409,
      code: "ORDER_CANCEL_STATE_CONFLICT",
    });
  });

  it("allows empty optional titles for drafts and publications while requiring non-empty body", () => {
    expect(normalizeDraftUpdate({ title: "   ", body: "这是一段正文说明", expected_version: 1 }).title).toBe("");
    expect(normalizePublication({ title: "", body: "纯正文发布测试", content_kind: "product", expected_version: 1 }, {}).title).toBe("");
    expect(() => normalizePublication({ title: "", body: "   ", content_kind: "product", expected_version: 1 }, {})).toThrow(/作品说明/);
  });
});
