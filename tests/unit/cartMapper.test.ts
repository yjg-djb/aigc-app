import { describe, expect, it } from "vitest";

import { apiCartItemsToCartLines, cartLineKey } from "../../src/app/features/cart/mapper";
import type { ApiCartItem } from "../../src/app/features/cart/types";

describe("cart DTO mapping", () => {
  it("uses a stable base key when no variant is selected", () => {
    expect(cartLineKey(12)).toBe("12:base");
    expect(cartLineKey(12, null)).toBe("12:base");
    expect(cartLineKey(12, "variant-1")).toBe("12:variant-1");
  });

  it("maps remote product IDs to local catalog IDs and preserves the cart row ID", () => {
    const items: ApiCartItem[] = [{
      id: "cart-1",
      product_id: "remote-1",
      variant_id: "variant-1",
      quantity: 3,
    }];

    expect(apiCartItemsToCartLines(items, [{ id: 7, remoteId: "remote-1" }])).toEqual([{
      key: "7:variant-1",
      productId: 7,
      variantId: "variant-1",
      quantity: 3,
      remoteCartId: "cart-1",
    }]);
  });

  it("drops unknown products and clamps invalid quantities", () => {
    const items: ApiCartItem[] = [
      { id: "too-many", product_id: "remote-1", quantity: 120 },
      { id: "invalid", product_id: "remote-2", quantity: 0 },
      { id: "unknown", product_id: "missing", quantity: 2 },
    ];

    expect(apiCartItemsToCartLines(items, [
      { id: 1, remoteId: "remote-1" },
      { id: 2, remoteId: "remote-2" },
    ])).toEqual([
      { key: "1:base", productId: 1, variantId: undefined, quantity: 99, remoteCartId: "too-many" },
      { key: "2:base", productId: 2, variantId: undefined, quantity: 1, remoteCartId: "invalid" },
    ]);
  });
});
