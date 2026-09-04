import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicProductListItem, PublicProductPage } from "../../shared/catalog/publicCatalogTypes.ts";

export type MarketProductMerge = {
  readonly products: readonly PublicProductListItem[];
  readonly nextCursor: string | null;
  readonly capped: boolean;
};

export function mergeMarketProductPage(
  current: readonly PublicProductListItem[],
  requestedCursor: string,
  page: PublicProductPage,
  maxLoaded: number,
): MarketProductMerge {
  const observed = new Set(current.map((product) => product.id));
  const duplicateIds: string[] = [];
  for (const product of page.items) {
    if (observed.has(product.id)) duplicateIds.push(product.id);
    observed.add(product.id);
  }
  if (duplicateIds.length > 0 || page.nextCursor === requestedCursor) {
    throw new MobileApiError({
      kind: "protocol",
      code: "MARKET_PRODUCT_CONTINUATION_INVALID",
      message: "商品目录续页与已加载范围重叠或游标没有推进。",
      details: { duplicateIds, requestedCursor, nextCursor: page.nextCursor },
    });
  }
  const products = [...current, ...page.items];
  const capped = products.length > maxLoaded || (products.length === maxLoaded && page.nextCursor !== null);
  return { products: products.slice(0, maxLoaded), nextCursor: capped ? null : page.nextCursor, capped };
}
