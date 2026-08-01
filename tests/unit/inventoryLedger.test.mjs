import { describe, expect, it } from "vitest";

import {
  appendLocalInventoryMovement,
  buildInventoryAlertResult,
} from "../../server/services/inventory.mjs";

describe("inventory governance", () => {
  it("classifies active SKU alerts using each variant threshold", () => {
    const result = buildInventoryAlertResult([
      { id:"product-1", store_id:"store-1", name:"城市夹克", status:"active" },
      { id:"product-2", store_id:"store-1", name:"草稿商品", status:"draft" },
    ], [
      { id:"variant-1", product_id:"product-1", name:"M / 灰", stock:0, low_stock_threshold:6 },
      { id:"variant-2", product_id:"product-1", name:"L / 灰", stock:2, low_stock_threshold:6 },
      { id:"variant-3", product_id:"product-1", name:"XL / 灰", stock:5, low_stock_threshold:6 },
      { id:"variant-4", product_id:"product-1", name:"XXL / 灰", stock:7, low_stock_threshold:6 },
      { id:"variant-5", product_id:"product-2", name:"S / 白", stock:0, low_stock_threshold:5 },
    ]);

    expect(result.summary).toEqual({ total:3, out_of_stock:1, critical:1, low:1 });
    expect(result.items.map(item => item.severity)).toEqual(["out_of_stock", "critical", "low"]);
    expect(result.items.every(item => item.product_id === "product-1")).toBe(true);
  });

  it("appends an immutable-style local movement and skips unchanged stock", () => {
    const db = { inventoryMovements:[] };
    const product = { id:"product-1", store_id:"store-1", name:"城市夹克" };
    const variant = { id:"variant-1", name:"M / 灰", sku:"JACKET-M", stock:3 };

    const movement = appendLocalInventoryMovement(db, {
      product,
      variant,
      previousStock:5,
      newStock:3,
      source:"order_checkout",
      reason:"订单创建扣减库存",
      referenceType:"order",
      referenceId:"order-1",
      createdBy:"user-1",
    });

    expect(movement).toMatchObject({ event_type:"decrease", previous_stock:5, new_stock:3, delta:-2, source:"order_checkout", reference_id:"order-1" });
    expect(db.inventoryMovements).toHaveLength(1);
    expect(appendLocalInventoryMovement(db, { product, variant, previousStock:3, newStock:3 })).toBeNull();
    expect(db.inventoryMovements).toHaveLength(1);
  });
});
