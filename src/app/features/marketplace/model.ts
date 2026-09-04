import { apiProductToCatalogRecord } from "../catalog/mapper";
import type { MarketApiProduct } from "../catalog/types";
import type { MarketCatalogMeta, MarketCategory, MarketDiscoveryCategory, MarketResourceType, MarketStoreType, ProductItem } from "../catalog/viewModel";
import { PRODUCTS } from "../../demo/fixtures/catalog";
import { RESOURCE_MARKET_META } from "../../demo/fixtures/marketplace";
import { readStored } from "../../utils/localStorage";

export const MARKET_DISCOVERY_CATEGORIES: MarketDiscoveryCategory[] = ["全部", "戒指", "项链", "耳饰", "服装", "鞋履", "潮玩", "家居"];

export const MARKET_CATEGORIES: MarketCategory[] = [...MARKET_DISCOVERY_CATEGORIES, "手链", "滑雪装备", "服装配饰", "汽车配饰", "电子饰品", "箱包", "礼物推荐"];

const DIRECT_PURCHASE_PRODUCT_IDS = new Set([4, 5, 10, 12, 18, 21, 25, 26, 29, 30]);

function normalizeMarketLabel(label: string, purchaseMode: Exclude<MarketResourceType, "全部">) {
  return /(模板|元素)/.test(label) ? purchaseMode : label;
}

function normalizeMarketCategory(productType: string): Exclude<MarketCategory, "全部"> {
  if (/T恤|长袖|裤子|半身裙|裙子|睡衣|帽子|服装/.test(productType)) return "服装";
  if (/鞋/.test(productType)) return "鞋履";
  if (/滑雪/.test(productType)) return "滑雪装备";
  if (MARKET_CATEGORIES.includes(productType as MarketCategory) && productType !== "全部") {
    return productType as Exclude<MarketCategory, "全部">;
  }
  return "礼物推荐";
}

export function getMarketMeta(product: ProductItem): MarketCatalogMeta {
  if (product.marketMeta) {
    const storedMode = String(product.marketMeta.resource);
    const resource: Exclude<MarketResourceType, "全部"> = storedMode === "直接购买" || storedMode === "支持定制"
      ? storedMode
      : DIRECT_PURCHASE_PRODUCT_IDS.has(product.id) ? "直接购买" : "支持定制";
    return { ...product.marketMeta, resource, label:normalizeMarketLabel(product.marketMeta.label, resource) };
  }
  const legacy = RESOURCE_MARKET_META[product.id];
  if (!legacy) {
    return {
      resource:"支持定制",
      category:normalizeMarketCategory(product.type),
      source:product.creator,
      sourceType:"商家",
      label:normalizeMarketLabel(product.tag || "可定制", "支持定制"),
      customCount:product.remixes,
    };
  }
  const resource: Exclude<MarketResourceType, "全部"> = DIRECT_PURCHASE_PRODUCT_IDS.has(product.id) ? "直接购买" : "支持定制";
  return { ...legacy, resource, label:normalizeMarketLabel(legacy.label, resource) };
}

export function apiProductToItem(product: MarketApiProduct): ProductItem {
  const mapped = apiProductToCatalogRecord(product);
  const sourceType: MarketStoreType = mapped.sourceType === "brand" ? "品牌" : mapped.sourceType === "creator" ? "创作者" : "商家";
  const resource: Exclude<MarketResourceType, "全部"> = mapped.customizable ? "支持定制" : "直接购买";
  const category = normalizeMarketCategory(mapped.category);
  return {
    id: mapped.id,
    remoteId: mapped.remoteId,
    title: mapped.title,
    type: mapped.category,
    creator: mapped.creator,
    lvl: "",
    canProduce: true,
    custom: mapped.customScore,
    price: `¥${mapped.basePrice.toLocaleString("zh-CN")}`,
    priceVersion: mapped.priceVersion,
    remixes: mapped.customCount,
    rating: mapped.rating,
    reviews: mapped.reviews,
    material: mapped.material,
    size: mapped.size,
    tag: normalizeMarketLabel(mapped.label, resource),
    story: mapped.description,
    img: mapped.imageUrl,
    variants: mapped.variants,
    variantCount: mapped.variantCount,
    marketMeta: {
      resource,
      category,
      source: mapped.creator,
      sourceType,
      label: normalizeMarketLabel(mapped.label, resource),
      customCount: mapped.customCount,
    },
  };
}

export function initialCatalog(presentationDemo: boolean, catalogStorageKey: string): ProductItem[] {
  if (presentationDemo) return [...PRODUCTS] as ProductItem[];
  const cached = readStored<ProductItem[]>(catalogStorageKey, []);
  const cachedRemoteProducts = cached.filter(product => Boolean(product.remoteId));
  return cachedRemoteProducts;
}
