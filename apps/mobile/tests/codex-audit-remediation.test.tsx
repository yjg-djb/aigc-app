import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodePublicProductDetail } from "../src/shared/catalog/publicCatalogDecoder";
import {
  matchedProductVariant,
  optionHasInStockVariant,
  productAttributes,
  selectProductAttribute,
} from "../src/features/create/productAttributes";
import { ProductAttributePanel } from "../src/features/create/ProductAttributePanel";
import { createDesignerPurchaseClient } from "../src/shared/ai/designerPurchaseClient";
import type { ConfirmedDesign } from "../src/shared/ai/agentClient/types";
import type { PublicProductVariant } from "../src/shared/catalog/publicCatalogTypes";

afterEach(() => {
  cleanup();
});

const ID_1 = "11111111-1111-4111-8111-111111111111";
const ID_2 = "22222222-2222-4222-8222-222222222222";
const ID_3 = "33333333-3333-4333-8333-333333333333";

describe("Mobile Codex audit remediation contracts", () => {
  it("P1-11 & P0-02: decodes merchant_reply/merchant_replied_at on reviews and sale_paused on variants", () => {
    const decoded = decodePublicProductDetail({
      product: {
        id: ID_1,
        store_id: ID_2,
        name: "极夜黑滑雪服",
        category: "apparel",
        resource_type: "product",
        description: "防水防风",
        cover_url: null,
        gallery: [],
        base_price: 599,
        currency: "CNY",
        delivery_min_days: 3,
        delivery_max_days: 7,
        after_sales_summary: "7天无理由",
        shipping_method: "express",
        shipping_fee: 0,
        price_version: "pv-1",
        price_updated_at: "2026-12-09T00:00:00.000Z",
        customizable: true,
        metadata: {},
        stores: { id: ID_2, name: "北境雪线", store_type: "brand", status: "active" },
      },
      customization: null,
      variants: {
        total: 1,
        items: [{
          id: ID_3,
          product_id: ID_1,
          name: "极夜黑 / M",
          image_url: null,
          attributes: { color: "极夜黑", size: "M" },
          price: 599,
          price_version: "pv-1",
          stock: 8,
          manufacturing_spec: { sale_paused: true },
        }],
        next_cursor: null,
      },
      commerce: {
        delivery_min_days: 3,
        delivery_max_days: 7,
        after_sales_summary: "7天无理由",
        shipping_method: "express",
        shipping_fee: 0,
        price_version: "pv-1",
        price_updated_at: "2026-12-09T00:00:00.000Z",
        checked_at: "2026-12-09T01:00:00.000Z",
      },
      reviews: {
        average: 5,
        total: 1,
        items: [{
          id: ID_3,
          reviewer_name: "雪友",
          rating: 5,
          body: "非常保暖",
          published_at: "2026-12-08T12:00:00.000Z",
          merchant_reply: "感谢好评！",
          merchant_replied_at: "2026-12-09T01:00:00.000Z",
        }],
        next_cursor: null,
      },
    });

    expect(decoded.variants.items[0]?.salePaused).toBe(true);
    expect(decoded.reviews.items[0]?.merchantReply).toBe("感谢好评！");
    expect(decoded.reviews.items[0]?.merchantRepliedAt).toBe("2026-12-09T01:00:00.000Z");
  });

  it("P0-02 & P1-13: treats salePaused SKU as unavailable even with stock > 0 and rejects missing-dimension matches", () => {
    const variants: PublicProductVariant[] = [
      { id: ID_1, productId: ID_1, name: "停售黑M", imageUrl: null, attributes: { color: "极夜黑", size: "M" }, price: 599, priceVersion: "v1", stock: 10, salePaused: true },
      { id: ID_2, productId: ID_1, name: "在售黑L", imageUrl: null, attributes: { color: "极夜黑", size: "L" }, price: 599, priceVersion: "v1", stock: 3 },
      { id: ID_3, productId: ID_1, name: "仅颜色蓝", imageUrl: null, attributes: { color: "冰川蓝" }, price: 599, priceVersion: "v1", stock: 5 },
    ];
    const model = productAttributes(variants, ID_1);

    expect(optionHasInStockVariant(model, "size", "M")).toBe(false);
    expect(optionHasInStockVariant(model, "size", "L")).toBe(true);

    // Selecting tone="极夜黑" prefers purchasable L over paused M
    expect(selectProductAttribute(model, {}, "tone", "极夜黑")).toEqual({ tone: "极夜黑", size: "L" });

    // Nonexistent combination tone="冰川蓝" + size="L" must NOT match color-only SKU
    expect(matchedProductVariant(model, { tone: "冰川蓝", size: "L" })).toBeNull();

    // ProductAttributePanel shows "已暂停售卖" for paused SKU with positive stock
    const view = render(
      <ProductAttributePanel
        productId={ID_1}
        title="滑雪服"
        value={{ tone: "极夜黑", size: "M" }}
        preloaded={{ model, error: null, retry: vi.fn() }}
        onChange={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(view.getByText("已暂停售卖")).toBeTruthy();
  });

  it("P1-14: designerPurchaseClient decodes server-persisted selectedVariantId on purchase context", async () => {
    const transport = {
      requestWithMetadata: vi.fn(async () => ({
        status: 200,
        data: {
          product: {
            context: {
              designVersionId: ID_1,
              confirmationId: ID_1,
              productId: ID_2,
              storeId: ID_3,
              variantRequired: true,
              selectedVariantId: ID_3,
              validity: "quote_required",
              variants: [{ id: ID_3, name: "冰川蓝 / M" }],
            },
            product: {
              name: "防风滑雪服",
              description: "防水防风",
              storeName: "北境雪线",
            },
          },
        },
        metadata: { requestId: "req-1", traceId: null },
      })),
    };
    const client = createDesignerPurchaseClient(transport, () => {});
    const confirmed: ConfirmedDesign = {
      confirmationId: ID_1,
      replayed: false,
      source: { version: 1, accountId: ID_1, projectId: ID_2, agent: "creative", id: ID_3 },
      design: { taskId: ID_1, taskVersion: 1, identitySha256: "a".repeat(64) },
    };
    const result = await client.product(confirmed);
    expect(result.context.selectedVariantId).toBe(ID_3);
  });

  it("Round-2 P1-14: designerPurchaseClient decodes unavailableSelectedVariantId when locked SKU is paused", async () => {
    const transport = {
      requestWithMetadata: vi.fn(async () => ({
        status: 200,
        data: {
          product: {
            context: {
              designVersionId: ID_1,
              confirmationId: ID_1,
              productId: ID_2,
              storeId: ID_3,
              variantRequired: true,
              unavailableSelectedVariantId: ID_2,
              unavailableSelectedVariantName: "极夜黑 / M",
              validity: "quote_required",
              variants: [{ id: ID_3, name: "冰川蓝 / L" }],
            },
            product: {
              name: "防风滑雪服",
              description: "防水防风",
              storeName: "北境雪线",
            },
          },
        },
        metadata: { requestId: "req-2", traceId: null },
      })),
    };
    const client = createDesignerPurchaseClient(transport, () => {});
    const confirmed: ConfirmedDesign = {
      confirmationId: ID_1,
      replayed: false,
      source: { version: 1, accountId: ID_1, projectId: ID_2, agent: "creative", id: ID_3 },
      design: { taskId: ID_1, taskVersion: 1, identitySha256: "a".repeat(64) },
    };
    const result = await client.product(confirmed);
    expect(result.context.selectedVariantId).toBeUndefined();
    expect(result.context.unavailableSelectedVariantId).toBe(ID_2);
    expect(result.context.unavailableSelectedVariantName).toBe("极夜黑 / M");
  });
});
