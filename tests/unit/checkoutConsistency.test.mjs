import { describe, expect, it } from "vitest";

import {
  normalizeCheckoutPreflightInput,
  preflightLocalCheckout,
  publicProductDetail,
  stableLocalPriceVersion,
} from "../../server/services/checkout-consistency.mjs";

const productId = "30000000-0000-4000-8000-000000000053";
const variantId = "40000000-0000-4000-8000-000000000001";
const product = {
  id:productId,
  name:"测试商品",
  status:"active",
  base_price:680,
  customizable:true,
  delivery_min_days:7,
  delivery_max_days:12,
  after_sales_summary:"质量问题可申请售后复核",
  shipping_method:"标准可追踪配送",
  shipping_fee:0,
  metadata:{ rating:4.8, reviews:9 },
  updated_at:"2026-07-30T10:00:00.000Z",
};
const variant = {
  id:variantId,
  product_id:productId,
  name:"M",
  price:720,
  stock:3,
  updated_at:"2026-07-30T10:00:00.000Z",
};

describe("checkout consistency service", () => {
  it("returns an authoritative local preflight line with a stable price version", () => {
    const input = normalizeCheckoutPreflightInput({ items:[{
      line_key:"cart-line-1",
      product_id:productId,
      variant_id:variantId,
      quantity:2,
    }] });
    const result = preflightLocalCheckout({ products:[product], productVariants:[variant], stores:[] }, input, "2026-07-30T12:00:00.000Z");

    expect(result).toMatchObject({ ready:true, subtotal:1440, shipping_fee:0, total:1440 });
    expect(result.lines[0]).toMatchObject({
      status:"ready",
      unit_price:720,
      line_total:1440,
      stock:3,
      delivery_min_days:7,
      delivery_max_days:12,
      price_version:stableLocalPriceVersion(variant, 720),
    });
  });

  it("reports stock conflicts per line without trusting client prices", () => {
    const [input] = normalizeCheckoutPreflightInput({ items:[{
      product_id:productId,
      variant_id:variantId,
      quantity:4,
      unit_price:1,
    }] });
    const result = preflightLocalCheckout({ products:[product], productVariants:[variant], stores:[] }, [input]);

    expect(result.ready).toBe(false);
    expect(result.total).toBe(0);
    expect(result.lines[0]).toMatchObject({
      status:"blocked",
      code:"CHECKOUT_STOCK_SHORTAGE",
      stock:3,
      unit_price:null,
    });
  });

  it("projects only moderated review fields and an opaque cursor", () => {
    const detail = publicProductDetail(product, [
      { id:"50000000-0000-4000-8000-000000000001", reviewer_name:"用户甲", rating:5, body:"符合预期", published_at:"2026-07-30T11:00:00.000Z", user_id:"private" },
      { id:"50000000-0000-4000-8000-000000000002", reviewer_name:"用户乙", rating:4, body:"包装完整", published_at:"2026-07-29T11:00:00.000Z", user_id:"private" },
    ], { average:4.5, total:2 }, 1);

    expect(detail.reviews).toMatchObject({ average:4.5, total:2 });
    expect(detail.reviews.items[0]).not.toHaveProperty("user_id");
    expect(detail.reviews.next_cursor).toEqual(expect.any(String));
  });
});
