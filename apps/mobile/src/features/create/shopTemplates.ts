import type { PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";

export const emptyShopTemplate: CreateTemplate = { id: "choose-shop-template", title: copy.choose, productType: "", category: "recommended", source: "", sourceType: "", image: undefined };

export function formatTemplatePrice(product: Pick<PublicProductListItem, "basePrice" | "currency" | "hasVariants" | "variantCount">): string | undefined {
  if (!Number.isFinite(product.basePrice) || product.basePrice <= 0) return undefined;
  const formatted = formatMoney(product.basePrice, product.currency);
  return product.hasVariants && product.variantCount > 1 ? `${formatted} 起` : formatted;
}

export function formatTemplateCustomTag(product: Pick<PublicProductListItem, "customizationRules" | "category">): string | undefined {
  const scope = product.customizationRules?.scope?.trim();
  if (scope && scope.length <= 10) return scope;
  const category = product.category.trim();
  return category && category.length <= 8 ? category : undefined;
}

export function shopTemplatesFromProducts(products: readonly PublicProductListItem[]): CreateTemplate[] {
  return products.filter(product => product.store?.status === "active" && product.storeId === product.store.id && product.customizable
    && product.resourceType !== "element" && !!product.coverUrl).map(product => ({
      id: product.id, productId: product.id, title: product.name, productType: product.category, category: "recommended",
      source: product.store!.name, sourceType: copy.recommendation, image: { uri: product.coverUrl! },
      priceText: formatTemplatePrice(product),
      customTag: formatTemplateCustomTag(product),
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
