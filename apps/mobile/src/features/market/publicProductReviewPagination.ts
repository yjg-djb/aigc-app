import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProductDetail } from "../../shared/catalog/publicCatalogTypes.ts";

export type PublicProductReview = PublicProductDetail["reviews"]["items"][number];
export type PublicProductReviewView = PublicProductDetail["reviews"] & {
  readonly capped: boolean;
};
export type PublicProductDetailPageView = Omit<PublicProductDetail, "reviews"> & {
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
    reviewAverage:detail.reviews.average,
    reviewTotal:detail.reviews.total,
  });
}

export function initialPublicProductDetailView(detail: PublicProductDetail): PublicProductDetailPageView {
  return { ...detail,reviews:{ ...detail.reviews,capped:false } };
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
    product:current.product,
    commerce:current.commerce,
    reviews:{
      average:current.reviews.average,
      total:current.reviews.total,
      items,
      nextCursor:capped ? null : page.reviews.nextCursor,
      capped,
    },
  };
}
