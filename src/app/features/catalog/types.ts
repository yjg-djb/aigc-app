export type ProductStatus = "draft" | "pending_review" | "active" | "rejected" | "archived";
export type ProductReviewStatus = Extract<ProductStatus, "pending_review" | "active" | "rejected">;

export type ProductVariant = {
  id: string;
  product_id: string;
  name: string;
  sku?: string | null;
  attributes: Record<string, string>;
  price: number;
  stock: number;
  created_at?: string;
};

export type ProductVariantInput = Omit<ProductVariant, "id" | "product_id" | "created_at">;

export type MarketApiProduct = {
  id: string;
  store_id?: string | null;
  sku?: string | null;
  name: string;
  category: string;
  resource_type: "product" | "template" | "element";
  description?: string | null;
  cover_url?: string | null;
  gallery?: string[];
  base_price: number;
  currency?: string;
  customizable?: boolean;
  customization_schema?: Record<string, unknown>;
  status?: ProductStatus;
  metadata?: {
    material?: string;
    size?: string;
    source?: string;
    source_type?: "brand" | "creator" | "merchant";
    label?: string;
    custom_count?: number;
    rating?: number;
    reviews?: number;
    custom_score?: number;
    [key: string]: unknown;
  };
  created_at?: string;
  updated_at?: string;
  submitted_at?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
  review_reason?: string | null;
  product_variants?: ProductVariant[];
  stores?: {
    id?: string;
    name?: string;
    store_type?: "brand" | "creator" | "merchant";
    status?: string;
    owner_id?: string | null;
  } | null;
};

export type ProductCreateInput = Omit<MarketApiProduct, "id" | "created_at">;
export type MerchantProductPatch = Partial<Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">>;
