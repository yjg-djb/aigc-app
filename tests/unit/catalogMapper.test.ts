import { describe, expect, it } from "vitest";

import { apiProductToCatalogRecord } from "../../src/app/features/catalog/mapper";
import type { MarketApiProduct } from "../../src/app/features/catalog/types";

const baseProduct: MarketApiProduct = {
  id: "remote-product-1",
  name: "测试商品",
  category: "戒指",
  resource_type: "product",
  base_price: 680,
};

describe("apiProductToCatalogRecord", () => {
  it("maps required fields and applies stable production defaults", () => {
    const first = apiProductToCatalogRecord(baseProduct);
    const second = apiProductToCatalogRecord(baseProduct);

    expect(first).toMatchObject({
      id: first.id,
      remoteId: "remote-product-1",
      title: "测试商品",
      category: "戒指",
      creator: "平台商家",
      sourceType: "merchant",
      customizable: true,
      customScore: 88,
      basePrice: 680,
      customCount: 0,
      rating: 4.8,
      reviews: 0,
      material: "可选材质",
      size: "多规格",
      label: "支持定制",
      imageUrl: "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
      variants: [],
      variantCount: 0,
    });
    expect(first.id).toBeGreaterThanOrEqual(100000);
    expect(second.id).toBe(first.id);
  });

  it("honors legacy IDs and remote merchandising metadata", () => {
    const variant = {
      id: "variant-1",
      product_id: baseProduct.id,
      name: "12 号",
      attributes: { size: "12" },
      price: 720,
      stock: 3,
    };
    const mapped = apiProductToCatalogRecord({
      ...baseProduct,
      customizable: false,
      description: "商品说明",
      cover_url: "https://example.com/product.webp",
      product_variants: [variant],
      metadata: {
        legacy_id: 42,
        source: "测试品牌",
        source_type: "brand",
        custom_score: 95,
        custom_count: 12,
        rating: 4.9,
        reviews: 8,
        material: "925 银",
        size: "12 号",
        label: "限量",
      },
    });

    expect(mapped).toMatchObject({
      id: 42,
      creator: "测试品牌",
      sourceType: "brand",
      customizable: false,
      customScore: 95,
      customCount: 12,
      rating: 4.9,
      reviews: 8,
      material: "925 银",
      size: "12 号",
      label: "限量",
      description: "商品说明",
      imageUrl: "https://example.com/product.webp",
      variants: [variant],
      variantCount: 1,
    });
  });

  it("retains bounded variant metadata when list rows omit full variants",()=>{
    expect(apiProductToCatalogRecord({ ...baseProduct,variant_count:55,has_variants:true })).toMatchObject({
      variants:[],variantCount:55,
    });
    expect(()=>apiProductToCatalogRecord({ ...baseProduct,variant_count:1,has_variants:false })).toThrow("规格数量与公开规格标记不一致");
    expect(()=>apiProductToCatalogRecord({ ...baseProduct,variant_count:501,has_variants:true })).toThrow("规格数量超出");
  });

  it("does not reuse an invalid legacy ID", () => {
    const mapped = apiProductToCatalogRecord({
      ...baseProduct,
      metadata: { legacy_id: "not-a-number" },
    });

    expect(mapped.id).not.toBeNaN();
    expect(mapped.id).toBeGreaterThanOrEqual(100000);
  });
});
