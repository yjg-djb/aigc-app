export type ProductStatus = "draft" | "pending_review" | "active" | "rejected" | "archived" | "suspended";
export type ProductReviewStatus = Extract<ProductStatus, "pending_review" | "active" | "rejected" | "suspended">;
export type MerchantProductListStatus = ProductStatus | "all";
// counts: every product of the store per status (independent of the page and the search), when the server reports them.
export type MerchantProductPage = { items:MarketApiProduct[];next_cursor:string|null;has_more:boolean;counts?:Partial<Record<MerchantProductListStatus,number>> };
export type MerchantPolicyOptionCollection = "all" | "brands" | "licenses";
export type MerchantBrandOption = {
  id:string;resource_type:"brand";version:number;name:string;logo_url:string|null;owner_entity_name:string;relationship:"owned";
};
export type MerchantIpLicenseOption = {
  id:string;resource_type:"ip_license";version:number;brand_id:string|null;ip_name:string;license_reference:string;
  territories:string[];channels:string[];category_ids:string[];starts_at:string;expires_at:string;
  linked_brand:{ id:string;version:number;name:string;logo_url:string|null }|null;
};
export type MerchantPolicyOptionPage = {
  checked_at:string;store_id:string;collection:MerchantPolicyOptionCollection;
  brands:MerchantBrandOption[];brand_has_more:boolean;brand_next_cursor:string|null;
  licenses:MerchantIpLicenseOption[];license_has_more:boolean;license_next_cursor:string|null;
};
export type ProductReviewChangeDiffItem = {
  field: string;
  label: string;
  before: string;
  after: string;
  price_delta_pct?: number;
};
export type ProductReviewVariantSummary = {
  id?: string;
  name: string;
  sku: string | null;
  price: number;
  stock?: number;
  image_url?: string | null;
  attributes?: Record<string, string>;
  sale_paused?: boolean;
};
export type ProductReviewTemplateSummary = {
  id?: string;
  status: string;
  title?: string | null;
  fixed_attributes?: Array<{ label: string; value: string }>;
  editable_attributes?: Array<{ label: string; options: string[] }>;
  manufacturing_rules?: {
    allowed_processes?: string[];
    required_materials?: string[];
    forbidden_changes?: string[];
    quality_checks?: string[];
    design_zones?: Array<Record<string, unknown>>;
  };
  design_zones?: Array<Record<string, unknown>>;
};
export type ProductReviewQueueItem = {
  commerce_review?: import("./productReviewCommerce").ProductReviewCommerce;
  id:string;store_id:string;store_name:string;sku:string|null;name:string;category:string;description:string|null;cover_url:string|null;live_cover_url?:string|null;gallery?:string[];base_price:number;
  customizable:boolean;status:ProductReviewStatus;submitted_at:string|null;reviewed_at:string|null;review_reason:string|null;current_review_version_id:string|null;updated_at:string;
  brand_id?:string|null;
  ip_license_id?:string|null;
  customization_schema?:Record<string,unknown>;
  catalog_attributes?:Record<string,unknown>;
  product_template?:ProductReviewTemplateSummary|null;
  manufacturing_profile?:{ status:"draft"|"active"; process:string[]; materials:string[] }|null;
  manufacturing_binding?:{ status:"ready"|"blocked"; issues:Array<{ code:string; message:string }> };
  brand_info?:{ id:string; name:string|null; status:string|null; owner_entity_name:string|null }|null;
  ip_license_info?:{ id:string; ip_name:string|null; status:string|null; licensor_name:string|null; license_reference:string|null; expires_at:string|null }|null;
  store_qualification?:{ status:string|null; qualification_type:string|null; qualification_expires_at:string|null };
  delivery_min_days?:number;
  delivery_max_days?:number;
  shipping_fee?:number;
  shipping_method?:string;
  variants?:ProductReviewVariantSummary[];
  /** A change to a live product: the approved version keeps selling until this review is decided. */
  change_request?:boolean;
  change_diff?:ProductReviewChangeDiffItem[];
};
export type ProductReviewQueuePage = {items:ProductReviewQueueItem[];next_cursor:string|null;has_more:boolean;counts?:Partial<Record<ProductReviewStatus,number>>};

export type ProductVariant = {
  id: string;
  product_id: string;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  image_url?: string | null;
  attributes: Record<string, string>;
  price: number;
  price_version?: string;
  price_updated_at?: string;
  stock: number;
  low_stock_threshold?: number;
  weight_grams?: number | null;
  manufacturing_spec?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
  review_status?: "pending_review";
  review_version_id?: string;
};

export type ProductVariantInput = Omit<ProductVariant, "id" | "product_id" | "created_at" | "updated_at" | "price_version" | "price_updated_at" | "review_status" | "review_version_id">;
export type ProductVariantPage = { items:ProductVariant[];next_cursor:string|null;has_more:boolean };
export type ProductVariantGenerationInput = {
  axes:Array<{ key:string;label:string;values:string[] }>;
  sku_prefix?:string;
  price:number;
  stock:number;
  low_stock_threshold?:number;
  image_url?:string|null;
  weight_grams?:number;
  manufacturing_spec?:Record<string,unknown>;
};
export type ProductVariantGenerationResult = { items:ProductVariant[];skipped:number;review_status?:"pending_review";review_version_id?:string };
export type ProductReviewBatchResult = {
  batch:{ id:string;status:"pending"|"completed"|"partial"|"failed";total_count:number;succeeded_count:number;failed_count:number };
  items:Array<{ product_id:string;status:"succeeded"|"failed";error_message?:string|null }>;
};

export type MarketApiProduct = {
  id: string;
  store_id?: string | null;
  sku?: string | null;
  name: string;
  category: string;
  category_id?: string | null;
  brand_id?: string | null;
  ip_license_id?: string | null;
  catalog_attributes?: Record<string, string | number | boolean>;
  resource_type: "product" | "template" | "element";
  description?: string | null;
  cover_url?: string | null;
  gallery?: string[];
  base_price: number;
  currency?: string;
  delivery_min_days?: number;
  delivery_max_days?: number;
  after_sales_summary?: string;
  shipping_method?: string;
  shipping_fee?: number;
  price_version?: string;
  price_updated_at?: string;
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
  latest_review_status?: "approved" | "rejected" | null;
  current_review_version_id?: string | null;
  approved_review_version_id?: string | null;
  review_version?: {
    id: string;
    version: number;
    status: "pending" | "approved" | "rejected" | "withdrawn";
    snapshot?: Record<string, unknown>;
  } | null;
  product_variants?: ProductVariant[];
  variant_count?: number;
  active_variant_count?: number;
  // Sum of variant stock; null when the product has no variant.
  stock_total?: number | null;
  has_variants?: boolean;
  stores?: {
    id?: string;
    name?: string;
    store_type?: "brand" | "creator" | "merchant";
    status?: string;
    owner_id?: string | null;
  } | null;
};

export type ProductCategoryAttribute = {
  id: string;
  category_id: string;
  key: string;
  label: string;
  layer: "sales" | "display" | "manufacturing" | "ai_editable";
  value_type: "text" | "select" | "number" | "boolean";
  required: boolean;
  unit?: string | null;
  options: string[];
  applies_to_descendants: boolean;
  status: "active" | "disabled";
  sort_order: number;
};

export type ProductCategorySchema = {
  id: string;
  parent_id?: string | null;
  name: string;
  slug: string;
  allows_products: boolean;
  status: "active" | "disabled";
  sort_order: number;
  manufacturing_requirements: {
    allowed_materials: string[];
    allowed_processes: string[];
    required_limitations: string[];
    required_quality_checks: string[];
  };
  attributes: ProductCategoryAttribute[];
};

export type ProductCategoryPage = {
  items: ProductCategorySchema[];
  next_cursor: string | null;
  has_more: boolean;
};

export type ProductCommerceDetail = {
  product: Omit<MarketApiProduct,"product_variants">;
  variants: {
    total:number;
    items:ProductVariant[];
    next_cursor:string|null;
  };
  commerce: {
    delivery_min_days: number;
    delivery_max_days: number;
    after_sales_summary: string;
    shipping_method: string;
    shipping_fee: number;
    price_version: string;
    price_updated_at: string;
    checked_at: string;
  };
  reviews: {
    average: number;
    total: number;
    items: Array<{ id:string;reviewer_name:string;rating:number;body:string;published_at:string }>;
    next_cursor: string | null;
  };
};

export type ProductCreateInput = Omit<MarketApiProduct, "id" | "created_at">;
export type MerchantProductPatch = Partial<Omit<MarketApiProduct, "id" | "store_id" | "created_at" | "updated_at">>;

export type ProductImportPreflight = {
  valid:boolean;
  checked_at:string;
  task_type:"product_import";
  deployment_scope:"preview"|"production";
  item_count:number;
  fingerprint:string|null;
  items:ProductCreateInput[];
  errors:Array<{source_row:number;code:string;message:string}>;
};
export type ProductImportTaskResult = {
  task:{id:string;deployment_scope:"preview"|"production";task_type:"product_import";status:"queued"|"running"|"retry_wait"|"completed"|"partial"|"failed"|"rolled_back";item_count:number;success_count:number;failure_count:number;created_at:string;updated_at:string};
  count:number;
};

export type InventoryAlertResult = {
  summary: { total:number;out_of_stock:number;critical:number;low:number };
  items: Array<{ product_id:string;product_name:string;product_sku:string|null;variant_id:string;variant_name:string;variant_sku:string|null;stock:number;low_stock_threshold:number;severity:"out_of_stock"|"critical"|"low" }>;
  next_cursor:string|null;has_more:boolean;
};
export type InventoryMovement = {
  id:string;product_id:string;variant_id:string|null;event_type:"initial"|"increase"|"decrease"|"deleted";previous_stock:number|null;new_stock:number|null;delta:number;
  source:string;reason:string|null;product_name:string;variant_name:string;variant_sku:string|null;created_at:string;
};
export type InventoryMovementPage = {items:InventoryMovement[];next_cursor:string|null;has_more:boolean};
