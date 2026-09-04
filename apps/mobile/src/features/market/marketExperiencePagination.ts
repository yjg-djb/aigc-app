import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicMarketExperience } from "../../shared/catalog/publicCatalogTypes.ts";

export type MarketExperienceView = PublicMarketExperience & { readonly capped: boolean };

export function mergeMarketExperiencePages(
  current: MarketExperienceView,
  requestedCursor: string,
  page: PublicMarketExperience,
  maxLoaded: number,
): MarketExperienceView {
  if (page.version.id !== current.version.id || page.version.cacheVersion !== current.version.cacheVersion) {
    throw new MobileApiError({
      kind: "protocol",
      code: "MARKET_EXPERIENCE_VERSION_MISMATCH",
      message: "市场发布版本已变化，请重新读取。",
      details: { expected: current.version, received: page.version },
    });
  }
  const observedIds = new Set(current.items.map((item) => item.id));
  const observedKeys = new Set(current.items.map((item) => item.key));
  const duplicateIds: string[] = [];
  const duplicateKeys: string[] = [];
  for (const item of page.items) {
    if (observedIds.has(item.id)) duplicateIds.push(item.id);
    if (observedKeys.has(item.key)) duplicateKeys.push(item.key);
    observedIds.add(item.id);
    observedKeys.add(item.key);
  }
  if (duplicateIds.length > 0 || duplicateKeys.length > 0 || page.nextCursor === requestedCursor) {
    throw new MobileApiError({
      kind: "protocol",
      code: "MARKET_EXPERIENCE_CONTINUATION_INVALID",
      message: "市场栏目续页与已加载范围重叠或游标没有推进。",
      details: { duplicateIds, duplicateKeys, requestedCursor, nextCursor: page.nextCursor },
    });
  }
  const items = [...current.items, ...page.items];
  const capped = items.length > maxLoaded || (items.length === maxLoaded && page.nextCursor !== null);
  return {
    ...current,
    items: items.slice(0, maxLoaded),
    nextCursor: capped ? null : page.nextCursor,
    capped,
  };
}
