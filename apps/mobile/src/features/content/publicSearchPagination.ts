import type { PublicSearchPage, PublicSearchResult } from "../../shared/catalog/publicCatalogTypes.ts";

function resultKey(item: PublicSearchResult): string {
  return `${item.type}:${item.id}`;
}

export function mergePublicSearchPages(current: PublicSearchPage, page: PublicSearchPage): PublicSearchPage {
  const byKey = new Map(current.items.map((item) => [resultKey(item),item]));
  for (const item of page.items) {
    if (!byKey.has(resultKey(item))) byKey.set(resultKey(item),item);
  }
  const items = [...byKey.values()];
  return {
    items,
    nextCursor:page.nextCursor,
    suggestions:[...new Set([...current.suggestions,...page.suggestions])],
    meta:{ ...page.meta,resultCount:items.length },
  };
}
