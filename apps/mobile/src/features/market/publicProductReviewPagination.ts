import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProductDetail } from "../../shared/catalog/publicCatalogTypes.ts";

export type PublicProductReview = PublicProductDetail["reviews"]["items"][number];
export type PublicProductReviewView = PublicProductDetail["reviews"] & {
  readonly capped: boolean;
};
export type PublicProductVariantView = PublicProductDetail["variants"] & {
  readonly capped: boolean;
};
export type PublicProductDetailPageView = Omit<PublicProductDetail, "reviews" | "variants"> & {
  readonly variants: PublicProductVariantView;
  readonly reviews: PublicProductReviewView;
};

function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "undefined";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const record = value as Readonly<Record<string, unknown>>;
  return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(",")}}`;
}

function authoritySnapshot(detail: PublicProductDetailPageView | PublicProductDetail): string {
  return canonical({
    product:detail.product,
    commerce:{
      deliveryDays:detail.commerce.deliveryDays,
      afterSalesSummary:detail.commerce.afterSalesSummary,
      shipping:detail.commerce.shipping,
      priceVersion:detail.commerce.priceVersion,
      priceUpdatedAt:detail.commerce.priceUpdatedAt,
    },
    variantTotal:detail.variants.total,
    reviewAverage:detail.reviews.average,
    reviewTotal:detail.reviews.total,
  });
}

export function initialPublicProductDetailView(detail: PublicProductDetail): PublicProductDetailPageView {
  return { ...detail,variants:{ ...detail.variants,capped:false },reviews:{ ...detail.reviews,capped:false } };
}

export function mergePublicProductReviewPage(
  current: PublicProductDetailPageView,
  requestedCursor: string,
  page: PublicProductDetail,
  traceId: string | null,
  maxLoaded: number,
): PublicProductDetailPageView {
  if (current.reviews.nextCursor !== requestedCursor) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_INVALID",
      message:"商品评价续页不属于当前详情游标。",
      traceId,
      details:{ expectedCursor:current.reviews.nextCursor,requestedCursor },
    });
  }
  if (authoritySnapshot(current) !== authoritySnapshot(page)) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_SCOPE_MISMATCH",
      message:"商品或评价摘要已变化，请重新读取详情。",
      traceId,
      retryable:true,
      details:{ productId:current.product.id,requestedCursor },
    });
  }
  const loadedIds = new Set(current.reviews.items.map((review) => review.id));
  const overlappingIds = page.reviews.items.map((review) => review.id).filter((id) => loadedIds.has(id));
  if (
    overlappingIds.length > 0
    || (page.reviews.nextCursor !== null && page.reviews.nextCursor === requestedCursor)
    || (page.reviews.items.length === 0 && page.reviews.nextCursor !== null)
  ) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_INVALID",
      message:"商品评价续页存在重复记录或未推进游标。",
      traceId,
      details:{ requestedCursor,nextCursor:page.reviews.nextCursor,overlappingIds },
    });
  }
  const combined = [...current.reviews.items,...page.reviews.items];
  const items = combined.slice(0,maxLoaded);
  const capped = combined.length > maxLoaded || (items.length === maxLoaded && page.reviews.nextCursor !== null);
  return {
    customization:current.customization,
    product:current.product,
    commerce:current.commerce,
    variants:current.variants,
    reviews:{
      average:current.reviews.average,
      total:current.reviews.total,
      items,
      nextCursor:capped ? null : page.reviews.nextCursor,
      capped,
    },
  };
}

export function mergePublicProductVariantPage(
  current: PublicProductDetailPageView,
  requestedCursor: string,
  page: PublicProductDetail,
  traceId: string | null,
  maxLoaded: number,
): PublicProductDetailPageView {
  if (current.variants.nextCursor !== requestedCursor) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_INVALID",
      message:"商品规格续页不属于当前详情游标。",
      traceId,
      details:{ expectedCursor:current.variants.nextCursor,requestedCursor },
    });
  }
  if (authoritySnapshot(current) !== authoritySnapshot(page)) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_SCOPE_MISMATCH",
      message:"商品或规格总数已变化，请重新读取详情。",
      traceId,
      retryable:true,
      details:{ productId:current.product.id,requestedCursor },
    });
  }
  const loadedIds = new Set(current.variants.items.map((variant) => variant.id));
  const overlappingIds = page.variants.items.map((variant) => variant.id).filter((id) => loadedIds.has(id));
  if (overlappingIds.length > 0
    || (page.variants.nextCursor !== null && page.variants.nextCursor === requestedCursor)
    || (page.variants.items.length === 0 && page.variants.nextCursor !== null)) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_INVALID",
      message:"商品规格续页存在重复记录或未推进游标。",
      traceId,
      details:{ requestedCursor,nextCursor:page.variants.nextCursor,overlappingIds },
    });
  }
  const combined = [...current.variants.items,...page.variants.items];
  if (combined.length > current.variants.total
    || (page.variants.nextCursor !== null && combined.length >= current.variants.total)
    || (page.variants.nextCursor === null && combined.length !== current.variants.total)) {
    throw new MobileApiError({
      kind:"protocol",
      code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_INVALID",
      message:"商品规格续页与服务端精确总数不一致。",
      traceId,
      details:{ requestedCursor,total:current.variants.total,combinedCount:combined.length,nextCursor:page.variants.nextCursor },
    });
  }
  const items = combined.slice(0,maxLoaded);
  const capped = combined.length > maxLoaded || (items.length === maxLoaded && page.variants.nextCursor !== null);
  return {
    customization:current.customization,
    product:current.product,
    commerce:current.commerce,
    variants:{ total:current.variants.total,items,nextCursor:capped ? null : page.variants.nextCursor,capped },
    reviews:current.reviews,
  };
}
