import type { PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import type { ConnectedMarketData } from "./marketCatalogTypes.ts";
export type MarketProductFilter = "all" | "customizable" | "template";
export function selectMarketPresentation(data: ConnectedMarketData | null, query: string, category: string | null, filter: MarketProductFilter) {
  const normalized = query.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  const matches = (value: string) => !normalized || value.normalize("NFKC").toLocaleLowerCase("zh-CN").includes(normalized);
  const products = (data?.products ?? []).filter((product: PublicProductListItem) =>
    (!category || product.category === category) && (filter !== "customizable" || product.customizable)
    && (filter !== "template" || product.resourceType === "template" && product.customizable)
    && matches(`${product.name} ${product.category} ${product.description ?? ""}`));
  const experience = (data?.experience?.items ?? []).filter(item => matches(`${item.title} ${item.subtitle}`));
  return {
    categories: [...new Set((data?.products ?? []).map(product => product.category))],
    products,
    templates: products.filter(product => product.resourceType === "template" && product.customizable),
    brands: experience.filter(item => item.type === "store" || item.type === "brand_intro"),
    topics: experience.filter(item => item.type === "topic" || item.type === "section"),
  };
}
