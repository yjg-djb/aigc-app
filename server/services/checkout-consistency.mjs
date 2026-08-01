import crypto from "node:crypto";

import { isStoreQualificationCurrent } from "./store-qualification.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MAX_CHECKOUT_LINES = 50;
const MAX_REVIEW_PAGE_SIZE = 20;

export function isProductCommerceSchemaError(error) {
  return ["PGRST200", "PGRST202", "PGRST204", "PGRST205", "42P01", "42703"].includes(String(error?.code || ""))
    || /schema cache|preflight_checkout|product_reviews|price_version|delivery_min_days/iu.test(String(error?.message || ""));
}

function publicError(message, statusCode, code) {
  return Object.assign(new Error(message), { statusCode, code, expose:true });
}

function requireUuid(value, label) {
  const normalized = String(value || "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) {
    throw publicError(`${label}无效`, 400, "INVALID_RESOURCE_ID");
  }
  return normalized;
}

export function requireCommerceProductId(value) {
  return requireUuid(value, "商品标识");
}

export function normalizeCheckoutPreflightInput(input = {}) {
  if (!Array.isArray(input.items) || input.items.length < 1 || input.items.length > MAX_CHECKOUT_LINES) {
    throw publicError("结算商品数量无效", 400, "CHECKOUT_ITEMS_INVALID");
  }
  return input.items.map((item, index) => {
    const quantity = Number(item?.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      throw publicError("商品数量必须在 1 到 99 之间", 400, "CHECKOUT_QUANTITY_INVALID");
    }
    const productId = requireUuid(item?.product_id, "商品标识");
    const variantId = item?.variant_id ? requireUuid(item.variant_id, "规格标识") : null;
    const lineKey = String(item?.line_key || `${productId}:${variantId || "base"}`).trim().slice(0, 180);
    return {
      line_key: lineKey || `line-${index + 1}`,
      product_id: productId,
      variant_id: variantId,
      quantity,
    };
  });
}

export function normalizeCheckoutOrderItems(items) {
  const normalized = normalizeCheckoutPreflightInput({ items });
  return normalized.map((item, index) => {
    const source = items[index] || {};
    const expectedPriceVersion = requireUuid(source.expected_price_version, "价格版本");
    const customization = source.customization && typeof source.customization === "object" && !Array.isArray(source.customization)
      ? source.customization
      : {};
    if (JSON.stringify(customization).length > 12000) {
      throw publicError("单件商品的定制信息过长", 400, "CHECKOUT_CUSTOMIZATION_TOO_LARGE");
    }
    return {
      product_id:item.product_id,
      variant_id:item.variant_id,
      quantity:item.quantity,
      expected_price_version:expectedPriceVersion,
      customization,
    };
  });
}

export function stableLocalPriceVersion(record, price) {
  const digest = crypto
    .createHash("sha256")
    .update(`${record?.id || "unknown"}:${Number(price || 0).toFixed(2)}:${record?.price_updated_at || record?.updated_at || record?.created_at || "seed"}`)
    .digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-8${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

function localLineIssue(item, code, message) {
  return {
    line_key:item.line_key,
    product_id:item.product_id,
    variant_id:item.variant_id,
    status:"blocked",
    code,
    message,
    quantity:item.quantity,
    unit_price:null,
    line_total:null,
    stock:null,
    price_version:null,
    delivery_min_days:null,
    delivery_max_days:null,
    after_sales_summary:null,
    shipping_method:null,
    shipping_fee:0,
  };
}

export function preflightLocalCheckout(db, items, checkedAt = new Date().toISOString()) {
  const lines = items.map(item => {
    const product = (db.products || []).find(candidate => (
      String(candidate.id) === item.product_id && candidate.status === "active"
    ));
    if (!product) {
      return localLineIssue(item, "CHECKOUT_PRODUCT_UNAVAILABLE", "商品已下架或不存在");
    }
    if (product.store_id) {
      const store = product.stores || (db.stores || []).find(candidate => candidate.id === product.store_id);
      if (!isStoreQualificationCurrent(store)) {
        return localLineIssue(item, "CHECKOUT_PRODUCT_UNAVAILABLE", "商家资质已失效，商品暂不可购买");
      }
    }

    const variants = (db.productVariants || []).filter(candidate => String(candidate.product_id) === item.product_id);
    const variant = item.variant_id
      ? variants.find(candidate => String(candidate.id) === item.variant_id)
      : null;
    if (variants.length && !item.variant_id) {
      return localLineIssue(item, "CHECKOUT_VARIANT_REQUIRED", "请先选择商品规格");
    }
    if (item.variant_id && !variant) {
      return localLineIssue(item, "CHECKOUT_VARIANT_UNAVAILABLE", "所选规格已失效");
    }
    if (variant && Number(variant.stock) < item.quantity) {
      return {
        ...localLineIssue(item, "CHECKOUT_STOCK_SHORTAGE", "所选规格库存不足"),
        stock:Number(variant.stock || 0),
      };
    }

    const unitPrice = Number(variant?.price ?? product.base_price ?? 0);
    const priceRecord = variant || product;
    return {
      line_key:item.line_key,
      product_id:item.product_id,
      variant_id:item.variant_id,
      status:"ready",
      code:null,
      message:null,
      quantity:item.quantity,
      unit_price:unitPrice,
      line_total:unitPrice * item.quantity,
      stock:variant ? Number(variant.stock || 0) : null,
      price_version:priceRecord.price_version || stableLocalPriceVersion(priceRecord, unitPrice),
      delivery_min_days:Number(product.delivery_min_days ?? (product.customizable === false ? 2 : 7)),
      delivery_max_days:Number(product.delivery_max_days ?? (product.customizable === false ? 5 : 14)),
      after_sales_summary:String(product.after_sales_summary || "质量问题可申请售后复核"),
      shipping_method:String(product.shipping_method || "标准可追踪配送"),
      shipping_fee:Number(product.shipping_fee || 0),
    };
  });
  const ready = lines.every(line => line.status === "ready");
  const subtotal = lines.reduce((sum, line) => sum + Number(line.line_total || 0), 0);
  const shippingFee = lines.reduce((sum, line) => sum + Number(line.shipping_fee || 0), 0);
  return {
    ready,
    checked_at:checkedAt,
    currency:"CNY",
    subtotal,
    shipping_fee:shippingFee,
    total:subtotal + shippingFee,
    lines,
  };
}

export function normalizeReviewPageSize(value) {
  const requested = Number(value || 6);
  return Number.isInteger(requested) ? Math.min(MAX_REVIEW_PAGE_SIZE, Math.max(1, requested)) : 6;
}

export function encodeReviewCursor(review) {
  if (!review?.published_at || !review?.id) return null;
  return Buffer.from(JSON.stringify({ at:review.published_at, id:review.id }), "utf8").toString("base64url");
}

export function decodeReviewCursor(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(value), "base64url").toString("utf8"));
    const at = new Date(parsed.at);
    if (Number.isNaN(at.getTime())) throw new Error("invalid date");
    return { at:at.toISOString(), id:requireUuid(parsed.id, "评价游标") };
  } catch {
    throw publicError("评价游标无效", 400, "INVALID_REVIEW_CURSOR");
  }
}

export function publicProductDetail(product, reviews = [], summary = null, limit = 6, checkedAt = new Date().toISOString()) {
  const visible = reviews.slice(0, limit);
  const fallbackRating = Number(product?.metadata?.rating || 0);
  const fallbackCount = Number(product?.metadata?.reviews || 0);
  return {
    product,
    commerce:{
      delivery_min_days:Number(product.delivery_min_days ?? (product.customizable === false ? 2 : 7)),
      delivery_max_days:Number(product.delivery_max_days ?? (product.customizable === false ? 5 : 14)),
      after_sales_summary:String(product.after_sales_summary || "质量问题可申请售后复核"),
      shipping_method:String(product.shipping_method || "标准可追踪配送"),
      shipping_fee:Number(product.shipping_fee || 0),
      price_version:product.price_version || stableLocalPriceVersion(product, product.base_price),
      price_updated_at:product.price_updated_at || product.updated_at || product.created_at || checkedAt,
      checked_at:checkedAt,
    },
    reviews:{
      average:Number(summary?.average ?? fallbackRating),
      total:Number(summary?.total ?? fallbackCount),
      items:visible.map(review => ({
        id:review.id,
        reviewer_name:String(review.reviewer_name || "IDO 用户"),
        rating:Number(review.rating),
        body:String(review.body || ""),
        published_at:review.published_at,
      })),
      next_cursor:reviews.length > limit ? encodeReviewCursor(visible.at(-1)) : null,
    },
  };
}
