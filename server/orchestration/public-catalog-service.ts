import { performance } from "node:perf_hooks";

import type {
  CatalogReadRepository,
  MarketExperienceItem,
  PublicProductReview,
  SearchCandidate,
} from "../context/public-catalog.ts";
import {
  decodeMarketCursor,
  decodeProductCategoryCursor,
  decodeProductCursor,
  decodeReviewCursor,
  decodeVariantCursor,
  decodeSearchCursor,
  encodeMarketCursor,
  encodeReviewCursor,
  encodeVariantCursor,
  encodeSearchCursor,
  latencyBucket,
  normalizeMarketLimit,
  normalizeProductCategoryLimit,
  normalizeProductLimit,
  normalizeReviewLimit,
  normalizeVariantLimit,
  normalizeSearchLimit,
  normalizeSearchQuery,
  normalizeSearchType,
  publicCatalogError,
  requirePublicProductId,
  requirePublicStoreId,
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

function projectMarketItem(item: MarketExperienceItem): Record<string, unknown> {
  if (item.item_type === "store" && !item.store) {
    throw publicCatalogError("市场栏目投影无效", 500, "MARKET_EXPERIENCE_PROJECTION_INVALID");
  }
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
    async listCategories(cursorInput: string | null,limitInput: string | null) {
      const page=await repository.listCategories(decodeProductCategoryCursor(cursorInput),normalizeProductCategoryLimit(limitInput));
      return{items:page.items,next_cursor:page.nextCursor,has_more:page.nextCursor!==null};
    },
    async listProducts(cursorInput: string | null, limitInput: string | null) {
      const page = await repository.listProducts(decodeProductCursor(cursorInput),normalizeProductLimit(limitInput));
      return { items:page.items,next_cursor:page.nextCursor };
    },
    async storefront(storeIdInput: string, cursorInput: string | null, limitInput: string | null) {
      const page = await repository.readStorefront(requirePublicStoreId(storeIdInput),decodeProductCursor(cursorInput),normalizeProductLimit(limitInput));
      if (!page) throw publicCatalogError("店铺不存在或暂未营业",404,"STORE_NOT_FOUND");
      return { store:page.store,items:page.items,next_cursor:page.nextCursor };
    },
    async productDetail(
      productIdInput: string,
      variantCursorInput: string | null,
      variantLimitInput: string | null,
      reviewCursorInput: string | null,
      reviewLimitInput: string | null,
    ) {
      const productId = requirePublicProductId(productIdInput);
      const variantLimit = normalizeVariantLimit(variantLimitInput);
      const reviewLimit = normalizeReviewLimit(reviewLimitInput);
      const variantCursor = decodeVariantCursor(variantCursorInput,productId);
      const reviewCursor = decodeReviewCursor(reviewCursorInput,productId);
      const snapshot = await repository.readProductDetailSnapshot(
        productId,variantCursor,variantLimit+1,reviewCursor,reviewLimit+1,
      );
      if (!snapshot) throw publicCatalogError("商品不存在或当前不可购买", 404, "PRODUCT_NOT_FOUND");
      const product = snapshot.product;
      const visibleVariants = snapshot.variants.items.slice(0,variantLimit);
      const visibleReviews = snapshot.reviews.items.slice(0,reviewLimit);
      const checkedAt = now();
      return {
        product,
        customization:snapshot.customization ?? null,
        variants:{
          total:snapshot.variants.total,
          items:visibleVariants,
          next_cursor:snapshot.variants.items.length > variantLimit && visibleVariants.length
            ? encodeVariantCursor(snapshot.variants.cursorSources[visibleVariants.length-1]!,productId)
            : null,
        },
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
          average:snapshot.reviews.summary.average,
          total:snapshot.reviews.summary.total,
          items:visibleReviews.map(productReviewItem),
          next_cursor:snapshot.reviews.items.length > reviewLimit && visibleReviews.length
            ? encodeReviewCursor(visibleReviews[visibleReviews.length-1]!,productId)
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
      const snapshot = await repository.loadMarketExperience(now(),cursor,limit+1);
      if (!snapshot) {
        if (cursor) throw publicCatalogError("市场发布版本已经变化，请重新读取",409,"MARKET_EXPERIENCE_VERSION_CHANGED");
        return {
          version:{ ...FALLBACK_VERSION,source:"release_fallback" as const },
          items:[],next_cursor:null,fallback:true,
        };
      }
      const sourceItems = snapshot.items.slice(0,limit);
      const lastSource = sourceItems.at(-1);
      return {
        version:{ ...snapshot.version,source:"database" as const },
        items:sourceItems.map(projectMarketItem),
        next_cursor:snapshot.items.length > limit && lastSource
          ? encodeMarketCursor(snapshot.version,lastSource)
          : null,
        fallback:false,
      };
    },
  };
}

export type PublicCatalogService = ReturnType<typeof createPublicCatalogService>;
