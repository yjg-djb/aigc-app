import { performance } from "node:perf_hooks";

import type {
  CatalogReadRepository,
  MarketExperienceItem,
  PublicProductReview,
  SearchCandidate,
} from "../context/public-catalog.ts";
import {
  decodeMarketCursor,
  decodeProductCursor,
  decodeReviewCursor,
  decodeSearchCursor,
  encodeMarketCursor,
  encodeReviewCursor,
  encodeSearchCursor,
  latencyBucket,
  normalizeMarketLimit,
  normalizeProductLimit,
  normalizeReviewLimit,
  normalizeSearchLimit,
  normalizeSearchQuery,
  normalizeSearchType,
  publicCatalogError,
  requirePublicProductId,
} from "../context/public-catalog.ts";

const FALLBACK_VERSION = {
  id:"00000000-0000-4000-8000-000000000001",
  version_no:1,
  label:"IDO 市场基线",
  status:"published" as const,
  cache_version:"00000000-0000-4000-8000-000000000001",
  layout:{ density:"compact",signature:"curated-orbit" },
  effective_from:"2026-01-01T00:00:00.000Z",
  effective_until:null,
  published_at:"2026-01-01T00:00:00.000Z",
};

function safePublicImage(value: string | null): string | null {
  const image = String(value || "").trim();
  if (!image || image.length > 2_048) return null;
  if (image.startsWith("/") && !image.startsWith("//")) return image;
  try {
    const url = new URL(image);
    return url.protocol === "https:" && url.hostname === "images.unsplash.com" ? image : null;
  } catch {
    return null;
  }
}

function publicSearchResult(record: SearchCandidate): Record<string, unknown> {
  const result: Record<string, unknown> = {
    type:record.resource_type,
    id:record.resource_id,
    title:record.title.slice(0,160),
    subtitle:record.subtitle.slice(0,240),
    image_url:safePublicImage(record.image_ref),
    badge:record.badge.slice(0,40),
    score:record.score,
    target:{ type:record.resource_type,resource_id:record.resource_id },
  };
  if (record.resource_type === "product") {
    result.product = {
      category:String(record.metadata.category || ""),
      base_price:Number(record.metadata.base_price || 0),
      currency:String(record.metadata.currency || "CNY"),
      customizable:Boolean(record.metadata.customizable),
    };
  }
  if (record.resource_type === "creator") {
    result.content_id = record.metadata.content_id ? String(record.metadata.content_id) : null;
  }
  return result;
}

function afterMarketCursor(item: MarketExperienceItem, cursor: { readonly sortOrder: number;readonly id: string } | null): boolean {
  return !cursor || item.sort_order > cursor.sortOrder
    || (item.sort_order === cursor.sortOrder && item.id > cursor.id);
}

function projectMarketItem(item: MarketExperienceItem): Record<string, unknown> | null {
  if (item.item_type === "store" && !item.store) return null;
  const store = item.store;
  const asset = safePublicImage(store?.logo_url || item.asset_url);
  return {
    id:item.id,
    item_key:item.item_key,
    item_type:item.item_type,
    sort_order:item.sort_order,
    store_id:store?.id || item.store_id,
    title:store?.name || item.title,
    subtitle:store?.description || item.subtitle,
    asset_url:asset,
    payload:{
      ...item.payload,
      ...(store ? {
        type:store.store_type === "brand" ? "品牌" : store.store_type === "creator" ? "创作者" : "商家",
        qualification_current:true,
      } : {}),
    },
  };
}

function productReviewItem(review: PublicProductReview): Record<string, unknown> {
  return {
    id:review.id,
    reviewer_name:review.reviewer_name || "IDO 用户",
    rating:review.rating,
    body:review.body,
    published_at:review.published_at,
  };
}

export function createPublicCatalogService(
  repository: CatalogReadRepository,
  now: () => string = () => new Date().toISOString(),
) {
  return {
    listCategories() {
      return repository.listCategories();
    },
    async listProducts(cursorInput: string | null, limitInput: string | null) {
      const page = await repository.listProducts(decodeProductCursor(cursorInput),normalizeProductLimit(limitInput));
      return { items:page.items,next_cursor:page.nextCursor };
    },
    async productDetail(productIdInput: string, reviewCursorInput: string | null, reviewLimitInput: string | null) {
      const productId = requirePublicProductId(productIdInput);
      const reviewLimit = normalizeReviewLimit(reviewLimitInput);
      const reviewCursor = decodeReviewCursor(reviewCursorInput);
      const product = await repository.findProduct(productId);
      if (!product) throw publicCatalogError("商品不存在或当前不可购买", 404, "PRODUCT_NOT_FOUND");
      const [reviews,summary] = await Promise.all([
        repository.listProductReviews(productId,reviewCursor,reviewLimit+1),
        repository.summarizeProductReviews(productId),
      ]);
      const visible = reviews.slice(0,reviewLimit);
      const checkedAt = now();
      return {
        product,
        commerce:{
          delivery_min_days:product.delivery_min_days,
          delivery_max_days:product.delivery_max_days,
          after_sales_summary:product.after_sales_summary,
          shipping_method:product.shipping_method,
          shipping_fee:product.shipping_fee,
          price_version:product.price_version,
          price_updated_at:product.price_updated_at,
          checked_at:checkedAt,
        },
        reviews:{
          average:summary.average,
          total:summary.total,
          items:visible.map(productReviewItem),
          next_cursor:reviews.length > reviewLimit && visible.length
            ? encodeReviewCursor(visible[visible.length-1]!)
            : null,
        },
      };
    },
    async search(input: {
      readonly query: string | null;
      readonly type: string | null;
      readonly cursor: string | null;
      readonly limit: string | null;
      readonly authenticated: boolean;
    }) {
      const startedAt = performance.now();
      const query = normalizeSearchQuery(input.query);
      const type = normalizeSearchType(input.type);
      const limit = normalizeSearchLimit(input.limit);
      const rows = await repository.search({
        query,type,cursor:decodeSearchCursor(input.cursor,query,type),limit:limit+1,
      });
      const visible = rows.slice(0,limit);
      return {
        items:visible.map(publicSearchResult),
        next_cursor:rows.length > limit && visible.length ? encodeSearchCursor(visible[visible.length-1]!,query,type) : null,
        suggestions:[...new Set(visible.map(item => item.title).filter(Boolean))].slice(0,5),
        meta:{
          query,type,result_count:visible.length,
          latency_bucket:latencyBucket(performance.now()-startedAt),
          authenticated:input.authenticated,
        },
      };
    },
    async marketExperience(cursorInput: string | null, limitInput: string | null) {
      const cursor = decodeMarketCursor(cursorInput);
      const limit = normalizeMarketLimit(limitInput);
      const snapshot = await repository.loadMarketExperience(now());
      const sourceItems = snapshot?.items || [];
      const projected = sourceItems
        .filter(item => item.is_enabled && afterMarketCursor(item,cursor))
        .map(projectMarketItem)
        .filter((item): item is Record<string, unknown> => Boolean(item));
      const visibleStoreIds = new Set(projected
        .filter(item => item.item_type === "store")
        .flatMap(item => [item.item_key,item.store_id].filter((value): value is string => typeof value === "string")));
      const topicFiltered = projected.map(item => {
        if (item.item_type !== "topic") return item;
        const payload = item.payload as Record<string, unknown>;
        const storeIds = Array.isArray(payload.store_ids)
          ? payload.store_ids.map(String).filter(id => visibleStoreIds.has(id))
          : [];
        return { ...item,payload:{ ...payload,store_ids:storeIds } };
      }).filter(item => item.item_type !== "topic"
        || ((item.payload as Record<string, unknown>).store_ids as readonly string[]).length > 0);
      const page = topicFiltered.slice(0,limit+1);
      const items = page.slice(0,limit);
      const lastSource = items.length
        ? sourceItems.find(item => item.id === items[items.length-1]!.id)
        : null;
      return {
        version:{ ...(snapshot?.version || FALLBACK_VERSION),source:snapshot ? "database" : "release_fallback" },
        items,
        next_cursor:page.length > limit && lastSource ? encodeMarketCursor(lastSource) : null,
        fallback:!snapshot,
      };
    },
  };
}

export type PublicCatalogService = ReturnType<typeof createPublicCatalogService>;
