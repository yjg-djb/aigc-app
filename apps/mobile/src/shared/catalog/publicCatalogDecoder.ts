import { MobileApiError } from "../../platform/network/apiError.ts";
import type {
  PublicCatalogResourceType,
  PublicCatalogSearchType,
  PublicMarketExperience,
  PublicProduct,
  PublicProductCustomizationRules,
  PublicProductDetail,
  PublicProductListItem,
  PublicProductPage,
  PublicProductVariant,
  PublicSearchPage,
  PublicSearchResult,
  PublicStore,
} from "./publicCatalogTypes.ts";

type UnknownRecord = Record<string, unknown>;

function invalid(path: string): never {
  throw new MobileApiError({
    kind: "protocol",
    code: "INVALID_PUBLIC_API_RESPONSE",
    message: "公开服务返回的数据格式无效。",
    details: { path },
  });
}

function record(value: unknown, path: string): UnknownRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return invalid(path);
  return value as UnknownRecord;
}

function text(value: unknown, path: string): string {
  return typeof value === "string" ? value : invalid(path);
}

function nonEmptyText(value: unknown, path: string): string {
  const parsed = text(value, path).trim();
  return parsed ? parsed : invalid(path);
}

function nullableText(value: unknown, path: string): string | null {
  return value === null ? null : text(value, path);
}

function opaqueCursor(value: unknown, path: string): string | null {
  const cursor = nullableText(value,path);
  if (cursor !== null && (!cursor || cursor.length > 1_000 || !/^[A-Za-z0-9_-]+$/u.test(cursor))) invalid(path);
  return cursor;
}

function finiteNumber(value: unknown, path: string): number {
  return typeof value === "number" && Number.isFinite(value) ? value : invalid(path);
}

function integer(value: unknown, path: string, minimum = 0): number {
  const parsed = finiteNumber(value, path);
  return Number.isInteger(parsed) && parsed >= minimum ? parsed : invalid(path);
}

function booleanValue(value: unknown, path: string): boolean {
  return typeof value === "boolean" ? value : invalid(path);
}

function enumValue<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  return typeof value === "string" && allowed.includes(value as T) ? value as T : invalid(path);
}

function array(value: unknown, path: string): readonly unknown[] {
  return Array.isArray(value) ? value : invalid(path);
}

function stringArray(value: unknown, path: string): readonly string[] {
  return array(value, path).map((item, index) => text(item, `${path}[${index}]`));
}

function unknownRecord(value: unknown, path: string): Readonly<Record<string, unknown>> {
  return record(value, path);
}

function stringRecord(value: unknown, path: string): Readonly<Record<string, string>> {
  const source = record(value, path);
  return Object.fromEntries(Object.entries(source).map(([key, item]) => [key, text(item, `${path}.${key}`)]));
}

function dateText(value: unknown, path: string): string {
  const parsed = nonEmptyText(value, path);
  return Number.isFinite(new Date(parsed).getTime()) ? parsed : invalid(path);
}

function decodeStore(value: unknown, path: string): PublicStore | null {
  if (value === null) return null;
  const source = record(value, path);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    name: nonEmptyText(source.name, `${path}.name`),
    type: enumValue(source.store_type, ["brand", "creator", "merchant"], `${path}.store_type`),
    status: nonEmptyText(source.status, `${path}.status`),
  };
}

function decodeVariant(value: unknown, path: string): PublicProductVariant {
  const source = record(value, path);
  const spec = source.manufacturing_spec && typeof source.manufacturing_spec === "object" && !Array.isArray(source.manufacturing_spec)
    ? source.manufacturing_spec as Record<string, unknown>
    : null;
  const salePaused = source.sale_paused === true || spec?.sale_paused === true;
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    productId: nonEmptyText(source.product_id, `${path}.product_id`),
    name: nonEmptyText(source.name, `${path}.name`),
    imageUrl: nullableText(source.image_url, `${path}.image_url`),
    attributes: stringRecord(source.attributes, `${path}.attributes`),
    price: finiteNumber(source.price, `${path}.price`),
    priceVersion: nonEmptyText(source.price_version, `${path}.price_version`),
    stock: integer(source.stock, `${path}.stock`),
    ...(salePaused ? { salePaused: true } : {}),
  };
}

export function decodePublicProduct(value: unknown, path = "product"): PublicProduct {
  const source = record(value, path);
  const variants = array(source.product_variants, `${path}.product_variants`);
  if (variants.length > 500) invalid(`${path}.product_variants`);
  return {
    ...decodePublicProductBase(source,path),
    variants: variants.map((item, index) => decodeVariant(item, `${path}.product_variants[${index}]`)),
  };
}

function decodeCustomizationRules(schema: unknown): PublicProductCustomizationRules | undefined {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return undefined;
  const raw = (schema as UnknownRecord).commerce_rules;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const rule = raw as UnknownRecord;
  // Shadow real-time calibration may attach an internal `realtime_pricing` object
  // alongside `mode: "included" | "fixed"`; ignore it so internal config never leaks to buyers.
  if (
    rule.version !== 1
    || (rule.mode !== "included" && rule.mode !== "fixed" && rule.mode !== "realtime" && rule.mode !== "disabled")
    || typeof rule.fee_minor !== "number"
    || !Number.isSafeInteger(rule.fee_minor)
    || rule.fee_minor < 0
    || rule.fee_minor > 100_000_000
    || typeof rule.scope !== "string"
    || rule.scope.length > 500
  ) {
    return undefined;
  }
  return {
    mode: rule.mode,
    feeMinor: rule.fee_minor,
    scope: rule.scope.trim(),
  };
}

function decodePublicProductBase(source: UnknownRecord, path: string): Omit<PublicProduct, "variants"> {
  const minimumDays = integer(source.delivery_min_days, `${path}.delivery_min_days`);
  const maximumDays = integer(source.delivery_max_days, `${path}.delivery_max_days`);
  if (maximumDays < minimumDays) invalid(`${path}.delivery_max_days`);
  const customizationRules = decodeCustomizationRules(source.customization_schema);
  return {
    id: nonEmptyText(source.id, `${path}.id`),
    storeId: nullableText(source.store_id, `${path}.store_id`),
    name: nonEmptyText(source.name, `${path}.name`),
    category: nonEmptyText(source.category, `${path}.category`),
    resourceType: enumValue(source.resource_type, ["product", "template", "element"], `${path}.resource_type`),
    description: nullableText(source.description, `${path}.description`),
    coverUrl: nullableText(source.cover_url, `${path}.cover_url`),
    gallery: stringArray(source.gallery, `${path}.gallery`),
    basePrice: finiteNumber(source.base_price, `${path}.base_price`),
    currency: nonEmptyText(source.currency, `${path}.currency`),
    deliveryDays: { minimum: minimumDays, maximum: maximumDays },
    afterSalesSummary: text(source.after_sales_summary, `${path}.after_sales_summary`),
    shipping: {
      method: text(source.shipping_method, `${path}.shipping_method`),
      fee: finiteNumber(source.shipping_fee, `${path}.shipping_fee`),
    },
    priceVersion: nonEmptyText(source.price_version, `${path}.price_version`),
    priceUpdatedAt: dateText(source.price_updated_at, `${path}.price_updated_at`),
    customizable: booleanValue(source.customizable, `${path}.customizable`),
    ...(customizationRules ? { customizationRules } : {}),
    metadata: unknownRecord(source.metadata, `${path}.metadata`),
    store: decodeStore(source.stores, `${path}.stores`),
  };
}

function decodePublicProductListItem(value: unknown, path: string): PublicProductListItem {
  const source=record(value,path);
  if(Object.prototype.hasOwnProperty.call(source,"product_variants"))invalid(`${path}.product_variants`);
  const variantCount=integer(source.variant_count,`${path}.variant_count`);
  if(variantCount>500)invalid(`${path}.variant_count`);
  const hasVariants=booleanValue(source.has_variants,`${path}.has_variants`);
  if(hasVariants !== (variantCount>0))invalid(`${path}.has_variants`);
  return { ...decodePublicProductBase(source,path),variantCount,hasVariants };
}

export function decodePublicProductList(value: unknown): readonly PublicProductListItem[] {
  return decodePublicProductPage(value).items;
}

export function decodePublicProductPage(value: unknown): PublicProductPage {
  const source = record(value, "products");
  return {
    items:array(source.items, "products.items").map((item, index) => decodePublicProductListItem(item, `products.items[${index}]`)),
    nextCursor:source.next_cursor === undefined ? null : nullableText(source.next_cursor, "products.next_cursor"),
  };
}

function decodeCustomization(value: unknown): PublicProductDetail["customization"] {
  if (value === undefined || value === null) return null;
  const source = record(value, "productDetail.customization");
  const list = (item: unknown, path: string, max: number) => {
    const items = array(item, path).map((entry, index) => nonEmptyText(entry, `${path}[${index}]`));
    return items.length <= max && new Set(items).size === items.length && items.every(entry => entry.length <= 80) ? items : invalid(path);
  };
  if (typeof source.verified_by_store !== "boolean") invalid("productDetail.customization.verified_by_store");
  const options = array(source.options, "productDetail.customization.options");
  if (options.length > 20) invalid("productDetail.customization.options");
  return {
    verifiedByStore: source.verified_by_store as boolean,
    processes: list(source.processes, "productDetail.customization.processes", 30),
    options: options.map((item, index) => {
      const option = record(item, `productDetail.customization.options[${index}]`);
      const label = nonEmptyText(option.label, `productDetail.customization.options[${index}].label`);
      return { label: label.length <= 60 ? label : invalid(`productDetail.customization.options[${index}].label`),
        options: list(option.options, `productDetail.customization.options[${index}].options`, 30) };
    }),
  };
}

export function decodePublicProductDetail(value: unknown): PublicProductDetail {
  const source = record(value, "productDetail");
  const product = record(source.product, "productDetail.product");
  if (Object.prototype.hasOwnProperty.call(product,"product_variants")) invalid("productDetail.product.product_variants");
  const variants = record(source.variants, "productDetail.variants");
  const variantItems = array(variants.items, "productDetail.variants.items");
  const variantTotal = integer(variants.total, "productDetail.variants.total");
  if (variantTotal > 500 || variantItems.length > 20 || variantItems.length > variantTotal) {
    invalid("productDetail.variants");
  }
  const commerce = record(source.commerce, "productDetail.commerce");
  const reviews = record(source.reviews, "productDetail.reviews");
  const minimumDays = integer(commerce.delivery_min_days, "productDetail.commerce.delivery_min_days");
  const maximumDays = integer(commerce.delivery_max_days, "productDetail.commerce.delivery_max_days");
  if (maximumDays < minimumDays) invalid("productDetail.commerce.delivery_max_days");
  return {
    customization: decodeCustomization(source.customization),
    product: decodePublicProductBase(product, "productDetail.product"),
    variants: {
      total:variantTotal,
      items:variantItems.map((item,index) => decodeVariant(item,`productDetail.variants.items[${index}]`)),
      nextCursor:opaqueCursor(variants.next_cursor,"productDetail.variants.next_cursor"),
    },
    commerce: {
      checkedAt: dateText(commerce.checked_at, "productDetail.commerce.checked_at"),
      deliveryDays: { minimum: minimumDays, maximum: maximumDays },
      afterSalesSummary: text(commerce.after_sales_summary, "productDetail.commerce.after_sales_summary"),
      shipping: {
        method: text(commerce.shipping_method, "productDetail.commerce.shipping_method"),
        fee: finiteNumber(commerce.shipping_fee, "productDetail.commerce.shipping_fee"),
      },
      priceVersion: nonEmptyText(commerce.price_version, "productDetail.commerce.price_version"),
      priceUpdatedAt: dateText(commerce.price_updated_at, "productDetail.commerce.price_updated_at"),
    },
    reviews: {
      average: finiteNumber(reviews.average, "productDetail.reviews.average"),
      total: integer(reviews.total, "productDetail.reviews.total"),
      items: array(reviews.items, "productDetail.reviews.items").map((item, index) => {
        const review = record(item, `productDetail.reviews.items[${index}]`);
        const merchantReply = review.merchant_reply === undefined ? null : nullableText(review.merchant_reply, `productDetail.reviews.items[${index}].merchant_reply`);
        const merchantRepliedAt = review.merchant_replied_at === undefined || review.merchant_replied_at === null
          ? null
          : dateText(review.merchant_replied_at, `productDetail.reviews.items[${index}].merchant_replied_at`);
        return {
          id: nonEmptyText(review.id, `productDetail.reviews.items[${index}].id`),
          reviewerName: nonEmptyText(review.reviewer_name, `productDetail.reviews.items[${index}].reviewer_name`),
          rating: finiteNumber(review.rating, `productDetail.reviews.items[${index}].rating`),
          body: text(review.body, `productDetail.reviews.items[${index}].body`),
          publishedAt: dateText(review.published_at, `productDetail.reviews.items[${index}].published_at`),
          ...(merchantReply ? { merchantReply, merchantRepliedAt } : {}),
        };
      }),
      nextCursor: opaqueCursor(reviews.next_cursor, "productDetail.reviews.next_cursor"),
    },
  };
}

export function decodeSearchResult(value: unknown, path: string): PublicSearchResult {
  const source = record(value, path);
  const type = enumValue<PublicCatalogResourceType>(source.type, ["content", "product", "store", "creator"], `${path}.type`);
  const target = record(source.target, `${path}.target`);
  const product = source.product === undefined ? undefined : record(source.product, `${path}.product`);
  return {
    type,
    id: nonEmptyText(source.id, `${path}.id`),
    title: nonEmptyText(source.title, `${path}.title`),
    subtitle: text(source.subtitle, `${path}.subtitle`),
    imageUrl: source.image_url === undefined ? null : nullableText(source.image_url, `${path}.image_url`),
    badge: text(source.badge, `${path}.badge`),
    score: finiteNumber(source.score, `${path}.score`),
    target: {
      type: enumValue<PublicCatalogResourceType>(target.type, ["content", "product", "store", "creator"], `${path}.target.type`),
      resourceId: nonEmptyText(target.resource_id, `${path}.target.resource_id`),
    },
    ...(product ? {
      product: {
        category: text(product.category, `${path}.product.category`),
        basePrice: finiteNumber(product.base_price, `${path}.product.base_price`),
        currency: nonEmptyText(product.currency, `${path}.product.currency`),
        customizable: booleanValue(product.customizable, `${path}.product.customizable`),
      },
    } : {}),
    ...(source.content_id === undefined ? {} : { contentId: nullableText(source.content_id, `${path}.content_id`) }),
  };
}

export function decodePublicSearchPage(value: unknown): PublicSearchPage {
  const source = record(value, "search");
  const meta = record(source.meta, "search.meta");
  return {
    items: array(source.items, "search.items").map((item, index) => decodeSearchResult(item, `search.items[${index}]`)),
    nextCursor: source.next_cursor === undefined ? null : opaqueCursor(source.next_cursor, "search.next_cursor"),
    suggestions: stringArray(source.suggestions, "search.suggestions"),
    meta: {
      query: nonEmptyText(meta.query, "search.meta.query"),
      type: enumValue<PublicCatalogSearchType>(meta.type, ["all", "content", "product", "store", "creator"], "search.meta.type"),
      resultCount: integer(meta.result_count, "search.meta.result_count"),
      latencyBucket: nonEmptyText(meta.latency_bucket, "search.meta.latency_bucket"),
      authenticated: booleanValue(meta.authenticated, "search.meta.authenticated"),
    },
  };
}

export function decodePublicMarketExperience(value: unknown): PublicMarketExperience {
  const source = record(value, "market");
  const version = record(source.version, "market.version");
  return {
    version: {
      id: nonEmptyText(version.id, "market.version.id"),
      number: integer(version.version_no, "market.version.version_no", 1),
      label: nonEmptyText(version.label, "market.version.label"),
      cacheVersion: nonEmptyText(version.cache_version, "market.version.cache_version"),
      source: enumValue(version.source, ["database", "release_fallback"], "market.version.source"),
    },
    items: array(source.items, "market.items").map((item, index) => {
      const path = `market.items[${index}]`;
      const marketItem = record(item, path);
      return {
        id: nonEmptyText(marketItem.id, `${path}.id`),
        key: nonEmptyText(marketItem.item_key, `${path}.item_key`),
        type: enumValue(marketItem.item_type, ["brand_intro", "store", "topic", "section"], `${path}.item_type`),
        sortOrder: integer(marketItem.sort_order, `${path}.sort_order`),
        storeId: nullableText(marketItem.store_id, `${path}.store_id`),
        title: nonEmptyText(marketItem.title, `${path}.title`),
        subtitle: text(marketItem.subtitle, `${path}.subtitle`),
        assetUrl: nullableText(marketItem.asset_url, `${path}.asset_url`),
        payload: unknownRecord(marketItem.payload, `${path}.payload`),
      };
    }),
    nextCursor: opaqueCursor(source.next_cursor, "market.next_cursor"),
    fallback: booleanValue(source.fallback, "market.fallback"),
  };
}
