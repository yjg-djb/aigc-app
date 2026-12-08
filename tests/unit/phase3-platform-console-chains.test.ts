import { describe, expect, it } from "vitest";
import { buildProductReviewChangeDiff } from "../../server/context/product-governance";
import { managementLabel, paymentStatusLabel, platformRoleLabel } from "../../src/app/features/management/managementLabels";

describe("Phase 3 backend & console domain helpers", () => {
  it("computes Rule 2 before/after change diff with percentage price deltas", () => {
    const diffs = buildProductReviewChangeDiff(
      { sku: "SKU-1", name: "经典棉 T 恤", category: "T恤", description: "旧描述", cover_url: "https://cdn.test/old.jpg", base_price: 100, customizable: false },
      { sku: "SKU-2", name: "升级重磅棉 T 恤", category: "卫衣", description: "新描述", cover_url: "https://cdn.test/new.jpg", base_price: 130, customizable: true },
    );
    expect(diffs).toEqual([
      { field: "name", label: "商品名称", before: "经典棉 T 恤", after: "升级重磅棉 T 恤" },
      { field: "sku", label: "商品 SKU", before: "SKU-1", after: "SKU-2" },
      { field: "category", label: "商品分类", before: "T恤", after: "卫衣" },
      { field: "base_price", label: "商品价格", before: "¥100.00", after: "¥130.00", price_delta_pct: 30 },
      { field: "description", label: "商品描述", before: "旧描述", after: "新描述" },
      { field: "cover_url", label: "商品主图", before: "原主图", after: "新主图" },
      { field: "customizable", label: "定制能力", before: "标准商品", after: "支持定制" },
    ]);

    const priceDrop = buildProductReviewChangeDiff(
      { sku: "S1", name: "卫衣", category: "卫衣", description: "同描述", cover_url: null, base_price: 200, customizable: true },
      { sku: "S1", name: "卫衣", category: "卫衣", description: "同描述", cover_url: null, base_price: 160, customizable: true },
    );
    expect(priceDrop).toEqual([
      { field: "base_price", label: "商品价格", before: "¥200.00", after: "¥160.00", price_delta_pct: -20 },
    ]);

    expect(buildProductReviewChangeDiff(
      { sku: "S1", name: "卫衣", category: "卫衣", description: "同描述", cover_url: null, base_price: 200, customizable: true },
      { sku: "S1", name: "卫衣", category: "卫衣", description: "同描述", cover_url: null, base_price: 200, customizable: true },
    )).toEqual([]);
  });

  it("localizes platform roles, payment statuses and governance priorities/actions", () => {
    expect(platformRoleLabel("super_admin")).toBe("超级管理员");
    expect(platformRoleLabel("merchant_reviewer")).toBe("店铺审核员");
    expect(platformRoleLabel("catalog_reviewer")).toBe("商品审核员");
    expect(platformRoleLabel("order_operator")).toBe("订单与售后运营");
    expect(platformRoleLabel("finance_operator")).toBe("财务与结算运营");
    expect(paymentStatusLabel("paid")).toBe("已支付");
    expect(paymentStatusLabel("refunding")).toBe("退款中");
    expect(paymentStatusLabel("unpaid")).toBe("未支付");
    expect(managementLabel("medium")).toBe("中");
    expect(managementLabel("qualification_update")).toBe("更新资质");
    expect(managementLabel("restore")).toBe("恢复营业");
  });
});
