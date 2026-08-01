import { describe, expect, it } from "vitest";

import {
  calculateAdjustedValue,
  normalizeCatalogTaskInput,
  normalizeProductImportInput,
} from "../../server/services/catalog-batch-tasks.mjs";

describe("merchant catalog batch tasks", () => {
  it("normalizes deduplicated product targets and supported operations", () => {
    expect(normalizeCatalogTaskInput({
      task_type:"price_adjust",
      product_ids:["product-1", "product-1", "product-2"],
      operation:"increase",
      value:"20.5",
    })).toEqual({
      task_type:"price_adjust",
      product_ids:["product-1", "product-2"],
      operation:"increase",
      value:20.5,
    });
    expect(normalizeCatalogTaskInput({
      task_type:"status_change",
      product_ids:["product-1"],
      operation:"submit_review",
    })).toEqual({
      task_type:"status_change",
      product_ids:["product-1"],
      operation:"submit_review",
    });
  });

  it("calculates set, increase and decrease changes without allowing negative results", () => {
    expect(calculateAdjustedValue(100, "set", 88)).toBe(88);
    expect(calculateAdjustedValue(100, "increase", 12.5)).toBe(112.5);
    expect(calculateAdjustedValue(100, "decrease", 20)).toBe(80);
    expect(() => calculateAdjustedValue(5, "decrease", 6, { integer:true })).toThrow("库存调整后不能小于 0");
  });

  it("rejects invalid task types, empty selections and fractional stock", () => {
    expect(() => normalizeCatalogTaskInput({ task_type:"delete", product_ids:["p1"], operation:"set", value:0 })).toThrow("批量任务类型不正确");
    expect(() => normalizeCatalogTaskInput({ task_type:"price_adjust", product_ids:[], operation:"set", value:1 })).toThrow("请选择 1 到 1000 个商品");
    expect(() => normalizeCatalogTaskInput({ task_type:"stock_adjust", product_ids:["p1"], operation:"increase", value:1.5 })).toThrow("库存调整值必须是整数");
  });

  it("normalizes product import rows without discarding source line evidence", () => {
    expect(normalizeProductImportInput({
      source_format:"csv",
      items:[
        { source_row:2, data:{ sku:"TEE-001", name:"弧光短袖" } },
        { source_row:4, data:{ sku:"TEE-002", name:"雾灰短袖" } },
      ],
    })).toEqual({
      task_type:"product_import",
      source_format:"csv",
      items:[
        { source_row:2, data:{ sku:"TEE-001", name:"弧光短袖" } },
        { source_row:4, data:{ sku:"TEE-002", name:"雾灰短袖" } },
      ],
    });
    expect(() => normalizeProductImportInput({ items:[] })).toThrow("没有可导入的商品");
    expect(() => normalizeProductImportInput({ items:Array.from({ length:201 }, () => ({})) })).toThrow("单次最多导入 200 个商品");
  });
});
