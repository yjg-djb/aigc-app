import { describe, expect, it } from "vitest";

import {
  buildProductReviewSnapshot,
  diffProductReviewSnapshots,
  syncLocalProductReviewTransition,
} from "../../server/services/product-review-versions.mjs";

function product(overrides = {}) {
  return {
    id:"product-1",
    store_id:"store-1",
    sku:"JACKET-01",
    name:"城市夹克",
    category:"服装",
    category_id:"category-1",
    catalog_attributes:{ material:"矿砂棉" },
    resource_type:"product",
    description:"标准版城市夹克",
    cover_url:"/jacket-v1.webp",
    gallery:[],
    base_price:699,
    currency:"CNY",
    customizable:true,
    customization_schema:{},
    metadata:{ material:"矿砂棉" },
    status:"active",
    submitted_at:"2026-07-27T10:00:00.000Z",
    reviewed_at:"2026-07-27T11:00:00.000Z",
    reviewed_by:"admin-1",
    created_at:"2026-07-27T09:00:00.000Z",
    ...overrides,
  };
}

const variants = [
  { id:"variant-1", product_id:"product-1", name:"M / 雾岩灰", sku:"JACKET-M", barcode:"690001", image_url:"/m.webp", attributes:{ size:"M", color:"雾岩灰" }, manufacturing_spec:{ materials:["矿砂棉"], processes:["车缝"], limitations:["不可改变版型"], quality_checks:["检查缝线"] }, price:699, stock:8, low_stock_threshold:5, weight_grams:860 },
];

describe("product review versions", () => {
  it("diffs reviewed content while ignoring operational stock changes", () => {
    const base = buildProductReviewSnapshot(product(), variants, null);
    const current = buildProductReviewSnapshot(
      product({ base_price:729, cover_url:"/jacket-v2.webp" }),
      [{ ...variants[0], stock:2 }],
      null,
    );

    expect(diffProductReviewSnapshots(current, base).map(change => change.label))
      .toEqual(["商品主图", "基础价格"]);
  });

  it("locks SKU manufacturing specifications into review evidence", () => {
    const base = buildProductReviewSnapshot(product(), variants, null);
    const current = buildProductReviewSnapshot(product(), [{
      ...variants[0],
      manufacturing_spec:{ ...variants[0].manufacturing_spec, quality_checks:["检查缝线", "检查色差"] },
    }], null);
    expect(diffProductReviewSnapshots(current, base)).toEqual([
      expect.objectContaining({ label:"规格变更：M / 雾岩灰", path:"variants.variant-1" }),
    ]);
  });

  it("creates an approved baseline and a locked pending version for local active products", () => {
    const before = product();
    const after = product({ status:"pending_review", base_price:729, submitted_at:"2026-07-28T10:00:00.000Z" });
    const db = { productReviewVersions:[], productVariants:variants, productTemplates:[] };

    syncLocalProductReviewTransition(db, before, after, "merchant-1");

    expect(db.productReviewVersions).toHaveLength(2);
    const pending = db.productReviewVersions.find(version => version.status === "pending");
    const approved = db.productReviewVersions.find(version => version.status === "approved");
    expect(pending).toMatchObject({ version:2, base_version_id:approved.id, submitted_by:"merchant-1" });
    expect(after).toMatchObject({ current_review_version_id:pending.id, approved_review_version_id:approved.id });
    expect(diffProductReviewSnapshots(pending.snapshot, approved.snapshot)).toEqual([
      expect.objectContaining({ label:"基础价格", before:699, after:729 }),
    ]);

    const withdrawn = { ...after, status:"draft" };
    syncLocalProductReviewTransition(db, after, withdrawn, "merchant-1");
    expect(pending.status).toBe("withdrawn");
    expect(withdrawn.current_review_version_id).toBe(approved.id);
  });
});
