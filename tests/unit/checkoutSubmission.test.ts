import { describe, expect, it } from "vitest";

import { PRODUCTS, type ProductItem } from "../../src/app/domain/catalog";
import {
  buildCheckoutOrderRequest,
  CHECKOUT_MESSAGES,
  purchasedCartLineKeys,
  validateCheckoutSubmission,
} from "../../src/app/domain/checkoutSubmission";
import type { ProductVariant } from "../../src/app/services/api";

const variant: ProductVariant = {
  id: "variant-checkout",
  product_id: "remote-checkout",
  name: "蓝色 · M",
  attributes: { color: "蓝色", material: "钛合金" },
  price: 999,
  stock: 5,
};
const remoteProduct: ProductItem & { remoteId: string } = {
  ...PRODUCTS[0],
  remoteId: "remote-checkout",
  variants: [variant],
  selectedVariant: variant,
  quantity: 2,
  cartLineId: "cart-line-explicit",
};
const idempotencyKey = "11111111-1111-4111-8111-111111111111";

describe("checkout submission rules", () => {
  it("blocks cart issues before every other checkout condition", () => {
    const result = validateCheckoutSubmission(
      [{ ...remoteProduct, cartIssue: "stock_shortage", selectedVariant: undefined }],
      true,
      false,
    );

    expect(result).toEqual({ valid: false, message: CHECKOUT_MESSAGES.cartIssue });
  });

  it("blocks products that require but do not have a selected variant", () => {
    const result = validateCheckoutSubmission(
      [{ ...remoteProduct, selectedVariant: undefined }],
      true,
      true,
    );

    expect(result).toEqual({ valid: false, message: CHECKOUT_MESSAGES.missingVariant });
  });

  it("blocks cloud checkout without a trusted identity", () => {
    const result = validateCheckoutSubmission([remoteProduct], true, false);

    expect(result).toEqual({ valid: false, message: CHECKOUT_MESSAGES.authRequired });
  });

  it("blocks local or empty products from a cloud order", () => {
    const localProduct = { ...remoteProduct, remoteId: undefined };

    expect(validateCheckoutSubmission([localProduct], true, true)).toEqual({
      valid: false,
      message: CHECKOUT_MESSAGES.unavailableProduct,
    });
    expect(validateCheckoutSubmission([], true, true)).toEqual({
      valid: false,
      message: CHECKOUT_MESSAGES.unavailableProduct,
    });
  });

  it("allows local demonstration checkout without a remote product identity", () => {
    const localProduct = { ...remoteProduct, remoteId: undefined };

    expect(validateCheckoutSubmission([localProduct], false, false)).toEqual({
      valid: true,
      remoteItems: [],
    });
  });

  it("builds an identity-only order request without client prices or totals", () => {
    const request = buildCheckoutOrderRequest(
      [remoteProduct],
      "address-checkout",
      "alipay",
      idempotencyKey,
    );

    expect(request).toEqual({
      items: [{
        product_id: remoteProduct.remoteId,
        variant_id: variant.id,
        quantity: 2,
        customization: {
          material: "钛合金",
          size: remoteProduct.size,
          variant_name: variant.name,
          color: "蓝色",
        },
      }],
      addressId: "address-checkout",
      idempotencyKey,
      note: "支付偏好：支付宝",
    });
    expect(request).not.toHaveProperty("price");
    expect(request).not.toHaveProperty("total");
    expect(request.items[0]).not.toHaveProperty("price");
    expect(request.items[0]).not.toHaveProperty("unit_price");
  });

  it("uses explicit cart line identities before deriving product and variant keys", () => {
    const derivedProduct = {
      ...remoteProduct,
      id: 8123,
      cartLineId: undefined,
    };

    expect([...purchasedCartLineKeys([remoteProduct, derivedProduct])]).toEqual([
      "cart-line-explicit",
      `8123:${variant.id}`,
    ]);
  });
});
