import type { PublicMarketExperience, PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import type { ConnectedMarketData } from "./marketCatalogTypes.ts";

export type MarketExperienceItem = PublicMarketExperience["items"][number];

export type ConnectedMarketRow =
  | { readonly kind:"experience-heading";readonly id:"experience-heading";readonly visibleCount:number }
  | { readonly kind:"experience";readonly id:string;readonly item:MarketExperienceItem }
  | { readonly kind:"experience-pagination";readonly id:"experience-pagination" }
  | { readonly kind:"catalog-heading";readonly id:"catalog-heading";readonly visibleCount:number }
  | { readonly kind:"product-row";readonly id:string;readonly products:readonly PublicProductListItem[] }
  | { readonly kind:"empty";readonly id:"empty";readonly filtered:boolean };

export function buildConnectedMarketRows(
  data: ConnectedMarketData,
  query: string,
  productColumns: 1 | 2,
): readonly ConnectedMarketRow[] {
  const normalized = query.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  const experience = (data.experience?.items ?? []).filter(item => !normalized
    || `${item.title}${item.subtitle}`.toLocaleLowerCase("zh-CN").includes(normalized));
  const products = data.products.filter(product => !normalized
    || `${product.name}${product.category}${product.description ?? ""}`.toLocaleLowerCase("zh-CN").includes(normalized));
  const rows: ConnectedMarketRow[] = [];
  if (experience.length) {
    rows.push({ kind:"experience-heading",id:"experience-heading",visibleCount:experience.length });
    rows.push(...experience.map(item => ({ kind:"experience" as const,id:`experience:${item.id}`,item })));
  }
  if (data.experience && (data.experience.items.length || data.experience.nextCursor)) {
    rows.push({ kind:"experience-pagination",id:"experience-pagination" });
  }
  rows.push({ kind:"catalog-heading",id:"catalog-heading",visibleCount:products.length });
  for (let index=0;index<products.length;index+=productColumns) {
    const rowProducts = products.slice(index,index+productColumns);
    rows.push({ kind:"product-row",id:`product-row:${rowProducts[0]!.id}`,products:rowProducts });
  }
  if (experience.length+products.length === 0) {
    rows.push({ kind:"empty",id:"empty",filtered:Boolean(normalized) });
  }
  return rows;
}
