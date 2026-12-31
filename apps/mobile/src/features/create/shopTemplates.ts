import type { PublicProductListItem } from "../../shared/catalog/publicCatalogTypes.ts";
import { formatMoney } from "../../shared/commerce/money.ts";
import type { CreateTemplate } from "./CreatePanels.tsx";
import { effectiveUnitPrice } from "./productAttributes.ts";
import { shopTemplateCopy as copy } from "../../shared/messages/shopTemplates.ts";

export const emptyShopTemplate: CreateTemplate = { id: "choose-shop-template", title: copy.choose, productType: "", category: "recommended", source: "", sourceType: "", image: undefined };

const PRODUCT_KIND_RULES: readonly (readonly [RegExp, string])[] = [
  [/耳机保护壳|耳机壳|蓝牙耳机壳/u, "耳机壳"],
  [/手机壳|保护壳/u, "手机壳"],
  [/滑雪服/u, "滑雪服"],
  [/冲锋衣/u, "冲锋衣"],
  [/睡衣套装|睡衣套|睡衣/u, "睡衣"],
  [/对戒/u, "对戒"],
  [/戒指|指环/u, "戒指"],
  [/项链|吊坠/u, "项链"],
  [/耳环|耳钉|耳饰/u, "耳饰"],
  [/手链|手镯/u, "手链"],
  [/卫衣/u, "卫衣"],
  [/T恤|短袖/u, "T恤"],
  [/外套|夹克|大衣/u, "外套"],
  [/长裤|机能裤|休闲裤|牛仔裤|裤子/u, "长裤"],
  [/手袋|手提包|帆布包|背包|斜挎包/u, "包袋"],
  [/改色膜|车膜/u, "车膜"],
  [/马克杯|保温杯|咖啡杯/u, "水杯"],
];

/** Extracts a concise, user-facing product noun (e.g. 手机壳 / 耳机壳 / 滑雪服) from the product title. */
export function extractProductShortKind(title: string, fallbackCategory?: string): string {
  const cleanTitle = title.trim();
  for (const [pattern, label] of PRODUCT_KIND_RULES) {
    if (pattern.test(cleanTitle)) return label;
  }
  const cleanCategory = fallbackCategory?.trim() ?? "";
  if (cleanCategory) return cleanCategory.length <= 6 ? cleanCategory : cleanCategory.slice(0, 6);
  return cleanTitle.length <= 4 ? cleanTitle : cleanTitle.slice(0, 4);
}

export function formatTemplatePrice(
  product: Pick<PublicProductListItem, "basePrice" | "currency" | "hasVariants" | "variantCount" | "customizationRules">,
): string | undefined {
  if (!Number.isFinite(product.basePrice) || product.basePrice <= 0) return undefined;
  const formatted = formatMoney(effectiveUnitPrice(product.basePrice, product.customizationRules), product.currency);
  return (product.hasVariants && product.variantCount > 1) || product.customizationRules?.mode === "realtime"
    ? `${formatted} 起`
    : formatted;
}

export function inferTemplateCustomizationCue(title: string, category?: string): string {
  const text = `${title} ${category ?? ""}`;
  if (/戒指|对戒|项链|吊坠|耳环|耳钉|耳饰|手链|手镯|珠宝|首饰/u.test(text)) return "以商品详情为准";
  if (/耳机保护壳|耳机壳/u.test(text)) return "配色 · 图案";
  if (/手机壳|滑雪服|冲锋衣|睡衣|卫衣|T恤|外套|服饰|服装|包袋/u.test(text)) return "图案 · 配色";
  return "专属定制";
}

export function formatTemplateCustomTag(product: Pick<PublicProductListItem, "name" | "customizationRules" | "category">): string {
  const scope = product.customizationRules?.scope?.trim();
  // A jewelry category alone does not establish a manufacturing capability.
  if (scope && product.customizationRules?.mode !== "disabled") {
    if (/^可在内圈(?:光滑处)?刻(?:英文字母|数字|日期|字)/u.test(scope)) return "内圈刻字";
    if (/^可在圆牌背面刻(?:英文字母|数字|日期|字)/u.test(scope)) return "圆牌背面刻字";
    if (scope.length <= 14) return scope;
  }
  return inferTemplateCustomizationCue(product.name, product.category);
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
