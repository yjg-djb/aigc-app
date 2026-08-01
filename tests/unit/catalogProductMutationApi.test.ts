import { beforeEach, describe, expect, it, vi } from "vitest";

const apiRequest = vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/api/client", () => ({ apiRequest }));

import {
  createProduct,
  updateMerchantProduct,
} from "../../src/app/services/api/catalog";

describe("merchant product mutation API", () => {
  beforeEach(() => apiRequest.mockReset().mockResolvedValue({}));

  it("forwards stable idempotency and optimistic-version fields", async () => {
    const idempotencyKey = "11111111-1111-4111-8111-111111111111";
    const product = {
      store_id:"store-1",
      sku:"SKU-1",
      name:"幂等商品",
      category:"服装",
      resource_type:"product" as const,
      description:"",
      cover_url:"",
      gallery:[],
      base_price:399,
      currency:"CNY",
      customizable:true,
      customization_schema:{},
      status:"draft" as const,
      metadata:{},
      updated_at:"2026-07-31T01:00:00.000Z",
    };

    await createProduct(product, idempotencyKey);
    await updateMerchantProduct(
      "product-1",
      { status:"pending_review" },
      idempotencyKey,
      product.updated_at,
    );

    expect(JSON.parse(apiRequest.mock.calls[0][1].body)).toMatchObject({
      name:"幂等商品",
      idempotency_key:idempotencyKey,
    });
    expect(JSON.parse(apiRequest.mock.calls[1][1].body)).toEqual({
      status:"pending_review",
      expected_updated_at:product.updated_at,
      idempotency_key:idempotencyKey,
    });
  });
});
