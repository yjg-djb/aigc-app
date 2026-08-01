import { describe, expect, it } from "vitest";

import { parseProductImportSource } from "../../src/app/utils/productImport";

describe("product import source parser", () => {
  it("keeps CSV source rows and supports quoted commas", () => {
    const parsed = parseProductImportSource([
      "sku,name,category,base_price,description,status",
      'TEE-001,"弧光, 解构短袖",服装,399,"支持, 定制",draft',
      "TEE-002,雾灰短袖,服装,429,,pending_review",
    ].join("\n"));

    expect(parsed.sourceFormat).toBe("csv");
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]).toMatchObject({
      source_row:2,
      data:{ sku:"TEE-001", name:"弧光, 解构短袖", description:"支持, 定制", base_price:"399" },
    });
    expect(parsed.rows[1]).toMatchObject({ source_row:3, data:{ status:"pending_review" } });
  });

  it("parses JSON arrays and reports file-level syntax problems clearly", () => {
    expect(parseProductImportSource('[{"sku":"RING-001"}]')).toEqual({
      sourceFormat:"json",
      rows:[{ source_row:1, data:{ sku:"RING-001" } }],
    });
    expect(() => parseProductImportSource("sku,name\nONLY-ONE"))
      .toThrow("CSV 缺少必需表头：category、base_price");
    expect(() => parseProductImportSource('[{"sku":]')).toThrow("JSON 格式不正确");
  });
});
