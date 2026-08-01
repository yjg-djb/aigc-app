import { describe, expect, it } from "vitest";

import {
  assertVariantIdentifiersAvailable,
  normalizeProductVariant,
  normalizeVariantGeneration,
  variantAttributeSignature,
} from "../../server/services/catalog.mjs";

describe("product variant combinations", () => {
  it("builds a deterministic cartesian product with merchant SKU fields", () => {
    const rows = normalizeVariantGeneration({
      axes:[
        { key:"size", label:"销售尺码", values:["S", "M"] },
        { key:"color", label:"成品配色", values:["石墨黑", "冰川白"] },
      ],
      sku_prefix:"JACKET-01",
      price:699,
      stock:8,
      low_stock_threshold:6,
      image_url:"/products/jacket.webp",
      weight_grams:860,
    }, "product-1");

    expect(rows).toHaveLength(4);
    expect(rows[0]).toMatchObject({
      name:"S / 石墨黑",
      sku:"JACKET-01-001",
      attributes:{ size:"S", color:"石墨黑" },
      image_url:"/products/jacket.webp",
      price:699,
      stock:8,
      low_stock_threshold:6,
      weight_grams:860,
    });
    expect(rows[3]?.sku).toBe("JACKET-01-004");
  });

  it("rejects oversized matrices and invalid merchandising fields", () => {
    expect(() => normalizeVariantGeneration({
      axes:[
        { key:"size", label:"尺码", values:Array.from({ length:11 }, (_, index) => `S${index}`) },
        { key:"color", label:"配色", values:Array.from({ length:10 }, (_, index) => `C${index}`) },
      ],
      price:100,
      stock:0,
    }, "product-1")).toThrow("单次最多生成 100 个规格组合");

    expect(() => normalizeProductVariant({
      name:"M / 石墨黑",
      barcode:"非法 条码",
      price:100,
      stock:1,
      weight_grams:100,
    }, "product-1")).toThrow("条码只能包含");
    expect(() => normalizeProductVariant({
      name:"M / 石墨黑",
      price:100,
      stock:1,
      weight_grams:-1,
    }, "product-1")).toThrow("重量必须是");
    expect(() => normalizeProductVariant({
      name:"M / 石墨黑",
      price:100,
      stock:1,
      low_stock_threshold:-1,
      weight_grams:100,
    }, "product-1")).toThrow("低库存阈值必须是");
  });

  it("keeps attribute signatures order-independent and rejects collisions", () => {
    expect(variantAttributeSignature({ color:"石墨黑", size:"M" }))
      .toBe(variantAttributeSignature({ size:"M", color:"石墨黑" }));
    expect(() => assertVariantIdentifiersAvailable([
      { id:"variant-1", sku:"SKU-001", barcode:"690001", attributes:{ size:"M", color:"石墨黑" } },
    ], {
      sku:"SKU-002",
      barcode:null,
      attributes:{ color:"石墨黑", size:"M" },
    })).toThrow("相同销售属性组合的规格已存在");
  });
});
