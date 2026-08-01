import type { ProductItem } from "../../domain/catalog";
import type { MarketApiProduct } from "./types";

export type MarketResourceValue = "支持定制" | "直接购买";
export type MarketCategoryValue = "戒指" | "项链" | "耳饰" | "服装" | "鞋履" | "潮玩" | "家居" | "手链" | "滑雪装备" | "服装配饰" | "汽车配饰" | "电子饰品" | "箱包" | "礼物推荐";

const MARKET_CATEGORIES: readonly MarketCategoryValue[] = [
  "戒指", "项链", "耳饰", "服装", "鞋履", "潮玩", "家居", "手链",
  "滑雪装备", "服装配饰", "汽车配饰", "电子饰品", "箱包", "礼物推荐",
];

export function normalizeMarketLabel(label: string, purchaseMode: MarketResourceValue) {
  return /(模板|元素)/.test(label) ? purchaseMode : label;
}

export function normalizeMarketCategory(productType: string): MarketCategoryValue {
  if (/T恤|长袖|裤子|半身裙|裙子|睡衣|帽子|服装/.test(productType)) return "服装";
  if (/鞋/.test(productType)) return "鞋履";
  if (/滑雪/.test(productType)) return "滑雪装备";
  if (MARKET_CATEGORIES.includes(productType as MarketCategoryValue)) {
    return productType as MarketCategoryValue;
  }
  return "礼物推荐";
}

function stableCatalogId(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }
  return 100000 + Math.abs(hash);
}

export function apiProductToItem(product: MarketApiProduct): ProductItem {
  const sourceType = product.metadata?.source_type === "brand"
    ? "品牌"
    : product.metadata?.source_type === "creator" ? "创作者" : "商家";
  const resource: MarketResourceValue = product.customizable === false ? "直接购买" : "支持定制";
  const category = normalizeMarketCategory(product.category);
  const legacyId = Number(product.metadata?.legacy_id);
  return {
    id: Number.isFinite(legacyId) && legacyId > 0 ? legacyId : stableCatalogId(product.id),
    remoteId: product.id,
    remoteStoreId: product.store_id ?? undefined,
    priceVersion: product.price_version,
    title: product.name,
    type: product.category,
    creator: product.metadata?.source || "平台商家",
    lvl: "",
    canProduce: true,
    custom: Number(product.metadata?.custom_score ?? 88),
    price: `¥${Number(product.base_price || 0).toLocaleString("zh-CN")}`,
    remixes: Number(product.metadata?.custom_count ?? 0),
    rating: Number(product.metadata?.rating ?? 4.8),
    reviews: Number(product.metadata?.reviews ?? 0),
    material: product.metadata?.material || "可选材质",
    size: product.metadata?.size || "多规格",
    tag: normalizeMarketLabel(product.metadata?.label || resource, resource),
    story: product.description || "支持在原有商品基础上进行个性化定制。",
    img: product.cover_url || "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    variants: product.product_variants ?? [],
    marketMeta: {
      resource,
      category,
      source: product.metadata?.source || "平台商家",
      sourceType,
      label: normalizeMarketLabel(product.metadata?.label || resource, resource),
      customCount: Number(product.metadata?.custom_count ?? 0),
    },
  };
}
