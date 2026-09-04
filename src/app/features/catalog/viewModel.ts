import type { ProductVariant } from "./types";

export type MarketResourceType = "全部" | "支持定制" | "直接购买";
export type MarketDiscoveryCategory = "全部" | "戒指" | "项链" | "耳饰" | "服装" | "鞋履" | "潮玩" | "家居";
export type MarketCategory = MarketDiscoveryCategory | "手链" | "滑雪装备" | "服装配饰" | "汽车配饰" | "电子饰品" | "箱包" | "礼物推荐";
export type MarketStoreType = "品牌" | "创作者" | "商家";

export type MarketCatalogMeta = {
  resource: Exclude<MarketResourceType, "全部">;
  category: Exclude<MarketCategory, "全部">;
  source: string;
  sourceType: MarketStoreType;
  label: string;
  customCount: number;
};

export type ProductItem = {
  id: number;
  title: string;
  type: string;
  creator: string;
  lvl: string;
  canProduce: boolean;
  custom: number;
  price: string;
  priceVersion?: string;
  remixes: number;
  rating: number;
  reviews: number;
  material: string;
  size: string;
  tag: string;
  story: string;
  img: string;
  remoteId?: string;
  marketMeta?: MarketCatalogMeta;
  variants?: ProductVariant[];
  variantCount?: number;
  selectedVariant?: ProductVariant;
  cartLineId?: string;
  remoteCartId?: string;
  quantity?: number;
  cartIssue?: "variant_unavailable" | "stock_shortage";
};

export function productRequiresVariantSelection(product: Pick<ProductItem, "variantCount" | "variants">): boolean {
  return (product.variantCount ?? product.variants?.length ?? 0)>0;
}
