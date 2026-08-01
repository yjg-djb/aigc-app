import type { MarketApiProduct, ProductVariant } from "./types";

export type CatalogProductRecord = {
  id: number;
  remoteId: string;
  title: string;
  category: string;
  creator: string;
  sourceType: "brand" | "creator" | "merchant";
  customizable: boolean;
  customScore: number;
  basePrice: number;
  priceVersion?: string;
  customCount: number;
  rating: number;
  reviews: number;
  material: string;
  size: string;
  label: string;
  description: string;
  imageUrl: string;
  variants: ProductVariant[];
};

function stableCatalogId(value: string) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }
  return 100000 + Math.abs(hash);
}

export function apiProductToCatalogRecord(product: MarketApiProduct): CatalogProductRecord {
  const customizable = product.customizable !== false;
  const fallbackLabel = customizable ? "支持定制" : "直接购买";
  const legacyId = Number(product.metadata?.legacy_id);

  return {
    id: Number.isFinite(legacyId) && legacyId > 0 ? legacyId : stableCatalogId(product.id),
    remoteId: product.id,
    title: product.name,
    category: product.category,
    creator: product.metadata?.source || "平台商家",
    sourceType: product.metadata?.source_type || "merchant",
    customizable,
    customScore: Number(product.metadata?.custom_score ?? 88),
    basePrice: Number(product.base_price || 0),
    priceVersion: product.price_version,
    customCount: Number(product.metadata?.custom_count ?? 0),
    rating: Number(product.metadata?.rating ?? 4.8),
    reviews: Number(product.metadata?.reviews ?? 0),
    material: product.metadata?.material || "可选材质",
    size: product.metadata?.size || "多规格",
    label: product.metadata?.label || fallbackLabel,
    description: product.description || "支持在原有商品基础上进行个性化定制。",
    imageUrl: product.cover_url || "/product-assets/fashion-accessories/fashion-accessories-1.jpg",
    variants: product.product_variants ?? [],
  };
}
