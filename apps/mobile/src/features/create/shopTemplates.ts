import type { PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";

export const emptyShopTemplate: CreateTemplate = { id: "choose-shop-template", title: copy.choose, productType: "", category: "recommended", source: "", sourceType: "", image: undefined };
export function shopTemplatesFromProducts(products: readonly PublicProductListItem[]): CreateTemplate[] {
  return products.filter(product => product.store?.status === "active" && product.storeId === product.store.id && product.customizable
    && product.resourceType !== "element" && !!product.coverUrl).map(product => ({
      id: product.id, productId: product.id, title: product.name, productType: product.category, category: "recommended",
      source: product.store!.name, sourceType: copy.recommendation, image: { uri: product.coverUrl! },
    }));
}
/** Shuffled once on load or explicit refresh, never during render. */
export function shuffleShopTemplates(items: readonly CreateTemplate[], random = Math.random): CreateTemplate[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index--) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other]!, result[index]!];
  }
  return result;
}
