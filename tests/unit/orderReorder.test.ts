import { describe, expect, it } from "vitest";

import { PRODUCTS, type ProductItem } from "../../src/app/domain/catalog";
import { resolveReorderItems } from "../../src/app/selectors/orderReorder";
import type { ProductVariant } from "../../src/app/services/api";
import type { DisplayOrder } from "../../src/app/utils/commerce";

const variant: ProductVariant = {
  id: "variant-a",
  product_id: "product-a",
  name: "黑色 / M",
  sku: "SKU-A",
  attributes: { color: "黑色", size: "M" },
  price: 299,
  stock: 5,
};
const product: ProductItem = {
  ...PRODUCTS[0],
  id: 7001,
  remoteId: "product-a",
  variants: [variant],
};
const order: DisplayOrder = {
  id: "#ORDER-A",
  title: "测试订单",
  status: "已完成",
  step: 6,
  date: "2026-07-27",
  delivery: "已签收",
  price: "¥598",
  material: "标准",
  size: "M",
  tracking: "",
  itemIds: [product.id],
  img: product.img,
  lines: [{
    id: "line-a",
    productId: product.id,
    variantId: variant.id,
    name: product.title,
    image: product.img,
    variant: variant.name,
    quantity: 2,
    unitPrice: "¥299",
    lineTotal: "¥598",
  }],
};

describe("resolveReorderItems", () => {
  it("restores the exact product variant and quantity", () => {
    const result = resolveReorderItems(order, [product]);
    expect(result.status).toBe("exact");
    expect(result.items[0]?.selectedVariant?.id).toBe(variant.id);
    expect(result.items[0]?.quantity).toBe(2);
  });

  it("keeps valid lines and reports a partial recovery", () => {
    const result = resolveReorderItems({
      ...order,
      lines: [
        ...order.lines!,
        { ...order.lines![0], id: "line-missing", productId: 9999 },
      ],
    }, [product]);
    expect(result.status).toBe("partial");
    expect(result.items).toHaveLength(1);
  });

  it("falls back to historical product ids when line variants are unavailable", () => {
    const result = resolveReorderItems({
      ...order,
      lines: [{ ...order.lines![0], variantId: "removed-variant" }],
    }, [product]);
    expect(result.status).toBe("legacy");
    expect(result.items).toEqual([product]);
  });

  it("does not create a checkout when every historical product is unavailable", () => {
    const result = resolveReorderItems(order, []);
    expect(result).toEqual({ items: [], status: "unavailable" });
  });
});
