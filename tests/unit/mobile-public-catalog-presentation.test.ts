import { describe, expect, it, vi } from "vitest";

import type { MobileApiClient, MobileApiResponse } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPublicCatalogRepository } from "../../apps/mobile/src/shared/catalog/publicCatalogRepository.ts";

const productId = "10000000-0000-4000-8000-000000000001";
const otherProductId = "10000000-0000-4000-8000-000000000009";
const product = {
  id: productId,
  store_id: null,
  name: "熔岩雪脊滑雪服",
  category: "滑雪服",
  resource_type: "product",
  description: "三层防水机能套装",
  cover_url: null,
  gallery: [],
  base_price: 1280,
  currency: "CNY",
  delivery_min_days: 7,
  delivery_max_days: 14,
  after_sales_summary: "支持质量问题售后",
  shipping_method: "快递",
  shipping_fee: 0,
  price_version: "20000000-0000-4000-8000-000000000001",
  price_updated_at: "2026-09-04T01:00:00.000Z",
  customizable: true,
  metadata: {},
  product_variants: [],
  stores: null,
};
const productListItem = (() => {
  const item: Record<string,unknown> = { ...product,variant_count:0,has_variants:false };
  delete item.product_variants;
  return item;
})();
const review = {
  id: "review-1",
  reviewer_name: "真实用户",
  rating: 5,
  body: "尺码准确",
  published_at: "2026-09-04T01:02:00.000Z",
};
const variant = {
  id:"30000000-0000-4000-8000-000000000001",product_id:productId,name:"M 码",image_url:null,
  attributes:{ size:"M" },price:1280,price_version:product.price_version,stock:8,
};

function detail(
  selectedProduct = product,
  reviews: { readonly average: number; readonly total: number; readonly items: readonly typeof review[]; readonly next_cursor: string | null } = {
    average: 5,
    total: 1,
    items: [review],
    next_cursor: null,
  },
  variants: { readonly total:number;readonly items:readonly typeof variant[];readonly next_cursor:string|null } = {
    total:1,items:[variant],next_cursor:null,
  },
) {
  const detailProduct:Record<string,unknown>={ ...selectedProduct };
  delete detailProduct.product_variants;
  return {
    product: detailProduct,
    variants,
    commerce: {
      checked_at: "2026-09-04T01:03:00.000Z",
      delivery_min_days: 7,
      delivery_max_days: 14,
      after_sales_summary: "支持质量问题售后",
      shipping_method: "快递",
      shipping_fee: 0,
      price_version: product.price_version,
      price_updated_at: product.price_updated_at,
    },
    reviews,
  };
}

function metadata<T>(data: T, overrides: Partial<MobileApiResponse<T>> = {}): MobileApiResponse<T> {
  return {
    data,
    status: 200,
    clientRequestId: "client-catalog",
    requestId: "server-catalog",
    traceId: "trace-catalog",
    idempotencyKey: null,
    idempotencyReplayed: null,
    ...overrides,
  };
}

describe("mobile public-catalog presentation reads", () => {
  it("retains anonymous product-page evidence without using metadata-free transport", async () => {
    const request = vi.fn();
    const requestWithMetadata = vi.fn().mockResolvedValue(metadata({ items: [productListItem], next_cursor: null }));
    const repository = createPublicCatalogRepository({ request, requestWithMetadata } as MobileApiClient);

    await expect(repository.listProductPage({ limit: 20 })).resolves.toMatchObject({
      value: { items: [{ id: productId }] },
      auth: "none",
      scope: "public-product-page",
      requestId: "server-catalog",
      traceId: "trace-catalog",
    });
    expect(request).not.toHaveBeenCalled();
    expect(requestWithMetadata).toHaveBeenCalledWith("/api/products?limit=20", { auth: "none" });
  });

  it("rejects full, inconsistent, or over-limit variant data in product list rows",async()=>{
    for(const invalidItem of [
      { ...productListItem,product_variants:[] },
      { ...productListItem,variant_count:1,has_variants:false },
      { ...productListItem,variant_count:501,has_variants:true },
    ]){
      const repository=createPublicCatalogRepository({
        request:vi.fn(),requestWithMetadata:vi.fn().mockResolvedValue(metadata({ items:[invalidItem],next_cursor:null })),
      } as MobileApiClient);
      await expect(repository.listProductPage()).rejects.toMatchObject({ code:"INVALID_PUBLIC_API_RESPONSE" });
    }
  });

  it("retains optional-identity search evidence", async () => {
    const requestWithMetadata = vi.fn().mockResolvedValue(metadata({
      items: [],
      next_cursor: null,
      suggestions: [],
      meta: { query: "雪服", type: "product", result_count: 0, latency_bucket: "lt_100ms", authenticated: false },
    }));
    const repository = createPublicCatalogRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient);

    await expect(repository.search({ query: "雪服", type: "product" })).resolves.toMatchObject({
      auth: "optional",
      scope: "public-search",
      requestId: "server-catalog",
    });
    expect(requestWithMetadata).toHaveBeenCalledWith("/api/search?q=%E9%9B%AA%E6%9C%8D&type=product&limit=12", { auth: "optional" });
  });

  it("rejects an unexpected status or missing server Request ID before decoding", async () => {
    const repository = createPublicCatalogRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata({ items: [] }, { status: 201, requestId: null })),
    } as MobileApiClient);

    await expect(repository.listProductPage()).rejects.toMatchObject({
      code: "PUBLIC_CATALOG_PRESENTATION_METADATA_INVALID",
      status: 201,
      traceId: "trace-catalog",
      details: { expectedStatus: 200, requestId: null, auth: "none", scope: "public-product-page" },
    });
  });

  it("rejects a product detail for a different target and preserves Trace ID", async () => {
    const repository = createPublicCatalogRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata(detail({ ...product, id: otherProductId }))),
    } as MobileApiClient);

    await expect(repository.getProductDetail(productId)).rejects.toMatchObject({
      code: "PUBLIC_PRODUCT_DETAIL_TARGET_MISMATCH",
      traceId: "trace-catalog",
      details: { expectedProductId: productId, receivedProductId: otherProductId },
    });
  });

  it("rejects duplicate review rows and a continuation cursor that does not advance", async () => {
    const requestWithMetadata = vi.fn()
      .mockResolvedValueOnce(metadata(detail(product, { average: 5, total: 2, items: [review, review], next_cursor: null })))
      .mockResolvedValueOnce(metadata(detail(product, { average: 5, total: 1, items: [review], next_cursor: "same-review-cursor" })));
    const repository = createPublicCatalogRepository({ request: vi.fn(), requestWithMetadata } as MobileApiClient);

    await expect(repository.getProductDetail(productId, { reviewLimit: 2 })).rejects.toMatchObject({
      code: "PUBLIC_PRODUCT_REVIEW_PAGE_INVALID",
      details: { requestedLimit: 2, receivedCount: 2, duplicateReviewIds: [review.id] },
    });
    await expect(repository.getProductDetail(productId, { reviewCursor: "same-review-cursor" })).rejects.toMatchObject({
      code: "PUBLIC_PRODUCT_REVIEW_CURSOR_STALLED",
      details: { cursor: "same-review-cursor" },
    });
  });

  it("rejects mismatched, duplicate, or stalled variant pages",async()=>{
    const duplicate={ total:2,items:[variant,variant],next_cursor:null };
    const stalled={ total:1,items:[variant],next_cursor:"same-variant-cursor" };
    const mismatched={ total:1,items:[{ ...variant,product_id:otherProductId }],next_cursor:null };
    for (const variants of [duplicate,mismatched]) {
      const repository=createPublicCatalogRepository({
        request:vi.fn(),requestWithMetadata:vi.fn().mockResolvedValue(metadata(detail(product,undefined,variants))),
      } as MobileApiClient);
      await expect(repository.getProductDetail(productId,{ variantLimit:2 })).rejects.toMatchObject({
        code:"PUBLIC_PRODUCT_VARIANT_PAGE_INVALID",
      });
    }
    const stalledRepository=createPublicCatalogRepository({
      request:vi.fn(),requestWithMetadata:vi.fn().mockResolvedValue(metadata(detail(product,undefined,stalled))),
    } as MobileApiClient);
    await expect(stalledRepository.getProductDetail(productId,{ variantCursor:"same-variant-cursor" }))
      .rejects.toMatchObject({ code:"PUBLIC_PRODUCT_VARIANT_CURSOR_STALLED" });
  });

  it("rejects a malformed product-review continuation before it can be retained", async () => {
    const repository = createPublicCatalogRepository({
      request: vi.fn(),
      requestWithMetadata: vi.fn().mockResolvedValue(metadata(
        detail(product, { average: 5, total: 1, items: [review], next_cursor: "bad/review/cursor" }),
      )),
    } as MobileApiClient);

    await expect(repository.getProductDetail(productId)).rejects.toMatchObject({
      code: "INVALID_PUBLIC_API_RESPONSE",
      details: { path: "productDetail.reviews.next_cursor" },
    });
  });
});

describe("product detail customization", () => {
  it("decodes the store's options strictly and treats an absent field as none", async () => {
    const { decodePublicProductDetail } = await import("../../apps/mobile/src/shared/catalog/publicCatalogDecoder.ts");
    expect(decodePublicProductDetail(detail()).customization).toBeNull();
    expect(decodePublicProductDetail({ ...detail(), customization: null }).customization).toBeNull();
    expect(decodePublicProductDetail({ ...detail(), customization: { verified_by_store: true, processes: ["激光刻字"], options: [{ label: "刻字字体", options: ["衬线", "手写"] }] } }).customization)
      .toEqual({ verifiedByStore: true, processes: ["激光刻字"], options: [{ label: "刻字字体", options: ["衬线", "手写"] }] });
    for (const bad of [{ verified_by_store: "yes", processes: [], options: [] }, { verified_by_store: true, processes: ["激光刻字", "激光刻字"], options: [] },
      { verified_by_store: true, processes: [], options: [{ label: "", options: [] }] }, { verified_by_store: true, processes: "激光刻字", options: [] }])
      expect(() => decodePublicProductDetail({ ...detail(), customization: bad })).toThrow();
  });
});
