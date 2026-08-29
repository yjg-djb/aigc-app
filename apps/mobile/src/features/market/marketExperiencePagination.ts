import type { PublicMarketExperience } from "../../shared/catalog/publicCatalogTypes.ts";

export function mergeMarketExperiencePages(
  current: PublicMarketExperience,
  page: PublicMarketExperience,
): PublicMarketExperience {
  const byId = new Map(current.items.map((item) => [item.id,item]));
  for (const item of page.items) {
    if (!byId.has(item.id)) byId.set(item.id,item);
  }
  return {
    ...current,
    items:[...byId.values()],
    nextCursor:page.nextCursor,
  };
}
