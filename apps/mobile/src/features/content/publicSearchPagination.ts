import { MobileApiError } from "../../platform/network/apiError.ts";
import type { PublicCatalogPresentationEvidence, PublicSearchPage, PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";

export type PublicSearchViewPage = PublicSearchPage & {
  readonly capped: boolean;
  readonly presentationEvidence: PublicCatalogPresentationEvidence<"optional">;
};

function resultKey(item: PublicSearchResult): string {
  return `${item.type}:${item.id}`;
}

export function mergePublicSearchPages(
  current: PublicSearchViewPage,
  requestedCursor: string,
  page: PublicSearchPage,
  presentationEvidence: PublicCatalogPresentationEvidence<"optional">,
  maxLoaded: number,
): PublicSearchViewPage {
  if (
    page.meta.query !== current.meta.query
    || page.meta.type !== current.meta.type
    || page.meta.authenticated !== current.meta.authenticated
  ) {
    throw new MobileApiError({
      kind: "protocol",
      code: "DISCOVERY_SEARCH_CONTINUATION_SCOPE_MISMATCH",
      message: "搜索续页不属于当前关键词、筛选或登录范围。",
      details: {
        expected: { query: current.meta.query, type: current.meta.type, authenticated: current.meta.authenticated },
        received: { query: page.meta.query, type: page.meta.type, authenticated: page.meta.authenticated },
      },
    });
  }

  const observed = new Set(current.items.map(resultKey));
  const duplicateKeys: string[] = [];
  for (const item of page.items) {
    const key = resultKey(item);
    if (observed.has(key)) duplicateKeys.push(key);
    observed.add(key);
  }
  if (duplicateKeys.length > 0 || page.nextCursor === requestedCursor) {
    throw new MobileApiError({
      kind: "protocol",
      code: "DISCOVERY_SEARCH_CONTINUATION_INVALID",
      message: "搜索续页与已加载范围重叠或游标没有推进。",
      details: { duplicateKeys, requestedCursor, nextCursor: page.nextCursor },
    });
  }

  const items = [...current.items, ...page.items];
  const capped = items.length > maxLoaded || (items.length === maxLoaded && page.nextCursor !== null);
  return {
    items: items.slice(0, maxLoaded),
    nextCursor: capped ? null : page.nextCursor,
    suggestions: [...new Set([...current.suggestions, ...page.suggestions])].slice(0, 20),
    meta: { ...page.meta, resultCount: Math.min(items.length, maxLoaded) },
    capped,
    presentationEvidence,
  };
}
