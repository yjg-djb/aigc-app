import { createHash } from "node:crypto";

export type SearchResourceType = "all" | "content" | "product" | "store" | "creator";

export interface ProductCategoryAttribute {
  readonly id: string;
  readonly category_id: string;
  readonly key: string;
  readonly label: string;
  readonly layer: "sales" | "display" | "manufacturing" | "ai_editable";
  readonly value_type: "text" | "select" | "number" | "boolean";
  readonly required: boolean;
  readonly unit: string | null;
  readonly options: readonly string[];
  readonly applies_to_descendants: boolean;
  readonly status: "active" | "disabled";
  readonly sort_order: number;
}

export interface ProductCategorySchema {
  readonly id: string;
  readonly parent_id: string | null;
  readonly name: string;
  readonly slug: string;
  readonly allows_products: boolean;
  readonly status: "active" | "disabled";
  readonly sort_order: number;
  readonly manufacturing_requirements: {
    readonly allowed_materials: readonly string[];
    readonly allowed_processes: readonly string[];
    readonly required_limitations: readonly string[];
    readonly required_quality_checks: readonly string[];
  };
  readonly attributes: readonly ProductCategoryAttribute[];
}

export interface ProductCategoryCursor {
  readonly sortOrder: number;
  readonly name: string;
  readonly id: string;
}

export interface ProductCategoryPage {
  readonly items: readonly ProductCategorySchema[];
  readonly nextCursor: string | null;
}

export interface PublicStore {
  readonly id: string;
  readonly name: string;
  readonly store_type: "brand" | "creator" | "merchant";
  readonly status: string;
  readonly owner_id?: string | null;
}

export interface PublicProductVariant {
  readonly id: string;
  readonly product_id: string;
  readonly name: string;
  readonly sku: string | null;
  readonly barcode: string | null;
  readonly image_url: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  readonly price: number;
  readonly price_version: string;
  readonly price_updated_at: string;
  readonly stock: number;
  readonly low_stock_threshold: number;
  readonly weight_grams: number | null;
  readonly manufacturing_spec: Readonly<Record<string, unknown>>;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface PublicProduct {
  readonly id: string;
  readonly store_id: string | null;
  readonly sku: string | null;
  readonly name: string;
  readonly category: string;
  readonly category_id: string | null;
  readonly brand_id: string | null;
  readonly ip_license_id: string | null;
  readonly catalog_attributes: Readonly<Record<string, string | number | boolean>>;
  readonly resource_type: "product" | "template" | "element";
  readonly description: string | null;
  readonly cover_url: string | null;
  readonly gallery: readonly string[];
  readonly base_price: number;
  readonly currency: string;
  readonly delivery_min_days: number;
  readonly delivery_max_days: number;
  readonly after_sales_summary: string;
  readonly shipping_method: string;
  readonly shipping_fee: number;
  readonly price_version: string;
  readonly price_updated_at: string;
  readonly customizable: boolean;
  readonly customization_schema: Readonly<Record<string, unknown>>;
  readonly status: "active";
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly created_at: string;
  readonly updated_at: string;
  readonly product_variants: readonly PublicProductVariant[];
  readonly stores: PublicStore | null;
}

export interface PublicProductListItem extends Omit<PublicProduct, "product_variants"> {
  readonly variant_count: number;
  readonly has_variants: boolean;
}

export interface ProductCursor {
  readonly at: string;
  readonly id: string;
}

export interface PublicProductPage {
  readonly items: readonly PublicProductListItem[];
  readonly nextCursor: string | null;
}

/** A public store page: the store's card and its products, under the same visibility rules as the market. */
export interface PublicStorefront extends PublicProductPage {
  readonly store: { readonly id: string; readonly name: string; readonly store_type: PublicStore["store_type"];
    readonly description: string | null; readonly logo_url: string | null };
}

export interface PublicProductReview {
  readonly id: string;
  readonly product_id: string;
  readonly reviewer_name: string;
  readonly rating: number;
  readonly body: string;
  readonly published_at: string;
}

export interface PublicProductReviewPageSnapshot {
  readonly items: readonly PublicProductReview[];
  readonly summary: {
    readonly average: number;
    readonly total: number;
  };
}

export interface ProductVariantCursor {
  readonly at: string;
  readonly id: string;
}

export interface PublicProductVariantPageSnapshot {
  readonly items: readonly PublicProductVariant[];
  readonly total: number;
  readonly cursorSources: readonly ProductVariantCursor[];
}

export interface PublicProductDetailSnapshot {
  readonly product: Omit<PublicProduct, "product_variants">;
  readonly variants: PublicProductVariantPageSnapshot;
  readonly reviews: PublicProductReviewPageSnapshot;
  /** Store-declared customization options for the APP attribute panel; absent when none apply. */
  readonly customization?: import("./manufacturing-constraints.ts").PublicProductCustomization | null;
}

export interface SearchCursor {
  readonly scope: string;
  readonly score: number;
  readonly at: string;
  readonly type: Exclude<SearchResourceType, "all">;
  readonly id: string;
}

export interface SearchCandidate {
  readonly resource_type: Exclude<SearchResourceType, "all">;
  readonly resource_id: string;
  readonly title: string;
  readonly subtitle: string;
  readonly image_ref: string | null;
  readonly badge: string;
  readonly score: number;
  readonly sort_at: string;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export interface MarketExperienceVersion {
  readonly id: string;
  readonly version_no: number;
  readonly label: string;
  readonly status: "published";
  readonly cache_version: string;
  readonly layout: Readonly<Record<string, unknown>>;
  readonly effective_from: string;
  readonly effective_until: string | null;
  readonly published_at: string | null;
}

export interface MarketExperienceItem {
  readonly id: string;
  readonly item_key: string;
  readonly item_type: "brand_intro" | "store" | "topic" | "section";
  readonly sort_order: number;
  readonly store_id: string | null;
  readonly title: string;
  readonly subtitle: string;
  readonly asset_url: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly is_enabled: boolean;
  readonly store: (PublicStore & {
    readonly logo_url: string | null;
    readonly description: string | null;
  }) | null;
}

export interface MarketExperienceSnapshot {
  readonly version: MarketExperienceVersion;
  readonly items: readonly MarketExperienceItem[];
}

export interface MarketCursor {
  readonly versionId: string;
  readonly cacheVersion: string;
  readonly sortOrder: number;
  readonly id: string;
}

export interface CatalogReadRepository {
  listCategories(cursor: ProductCategoryCursor | null,limit: number): Promise<ProductCategoryPage>;
  listProducts(cursor: ProductCursor | null, limit: number): Promise<PublicProductPage>;
  /** null when the store is not active or its qualification lapsed (its products are hidden then too). */
  readStorefront(storeId: string, cursor: ProductCursor | null, limit: number): Promise<PublicStorefront | null>;
  readProductDetailSnapshot(
    productId: string,
    variantCursor: ProductVariantCursor | null,
    variantLimit: number,
    reviewCursor: { readonly at: string; readonly id: string } | null,
    reviewLimit: number,
  ): Promise<PublicProductDetailSnapshot | null>;
  search(input: {
    readonly query: string;
    readonly type: SearchResourceType;
    readonly cursor: SearchCursor | null;
    readonly limit: number;
  }): Promise<readonly SearchCandidate[]>;
  loadMarketExperience(now: string, cursor: MarketCursor | null, limit: number): Promise<MarketExperienceSnapshot | null>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const PAGE_CURSOR_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.(?:\d{3}|\d{6})Z$/u;
const SEARCH_TYPES = new Set<SearchResourceType>(["all", "content", "product", "store", "creator"]);
const PRODUCT_CATEGORY_CURSOR_SCOPE = createHash("sha256").update("public-product-categories:v1:active-product-leaves").digest("hex");

export function publicCatalogError(message: string, statusCode: number, code: string): Error {
  return Object.assign(new Error(message), { statusCode,code,expose:true });
}

export function requirePublicStoreId(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw publicCatalogError("店铺标识无效", 400, "INVALID_RESOURCE_ID");
  return normalized;
}

export function requirePublicProductId(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) {
    throw publicCatalogError("商品标识无效", 400, "INVALID_RESOURCE_ID");
  }
  return normalized;
}

export function normalizeReviewLimit(value: string | null): number {
  if (!value) return 6;
  if (!/^[0-9]+$/u.test(value)) {
    throw publicCatalogError("评价分页数量必须在 1 到 20 之间", 400, "PUBLIC_PRODUCT_REVIEW_PAGE_LIMIT_INVALID");
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
    throw publicCatalogError("评价分页数量必须在 1 到 20 之间", 400, "PUBLIC_PRODUCT_REVIEW_PAGE_LIMIT_INVALID");
  }
  return parsed;
}

export function normalizeVariantLimit(value: string | null): number {
  if (!value) return 20;
  if (!/^[0-9]+$/u.test(value)) {
    throw publicCatalogError("规格分页数量必须在 1 到 20 之间", 400, "PUBLIC_PRODUCT_VARIANT_PAGE_LIMIT_INVALID");
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 20) {
    throw publicCatalogError("规格分页数量必须在 1 到 20 之间", 400, "PUBLIC_PRODUCT_VARIANT_PAGE_LIMIT_INVALID");
  }
  return parsed;
}

export function encodeProductCategoryCursor(sortOrder: unknown,name: unknown,id: unknown): string {
  const order=Number(sortOrder),label=String(name ?? "");
  if(!Number.isInteger(order)||order< -1_000_000||order>1_000_000||!label||label.length>120)throw publicCatalogError("商品分类分页游标内容无效",500,"PRODUCT_CATEGORY_CURSOR_ENCODING_INVALID");
  return Buffer.from(JSON.stringify({v:1,sort_order:order,name:label,id:requirePublicProductId(String(id)),scope:PRODUCT_CATEGORY_CURSOR_SCOPE}),"utf8").toString("base64url");
}

export function decodeProductCategoryCursor(value: unknown): ProductCategoryCursor | null {
  if(value==null||value==="")return null;
  try{
    const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");
    const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,sortOrder=Number(parsed.sort_order),name=String(parsed.name??"");
    if(parsed.v!==1||parsed.scope!==PRODUCT_CATEGORY_CURSOR_SCOPE||!Number.isInteger(sortOrder)||sortOrder< -1_000_000||sortOrder>1_000_000||!name||name.length>120)throw new Error("invalid");
    return{sortOrder,name,id:requirePublicProductId(String(parsed.id))};
  }catch{throw publicCatalogError("商品分类分页游标无效或与当前分类范围不匹配",400,"PRODUCT_CATEGORY_CURSOR_INVALID");}
}

export function normalizeProductCategoryLimit(value: unknown): number {
  const raw=value==null||value===""?"20":String(value).trim();
  if(!/^[0-9]+$/u.test(raw))throw publicCatalogError("商品分类分页大小必须是 1–50 的整数",400,"PRODUCT_CATEGORY_PAGE_LIMIT_INVALID");
  const limit=Number(raw);if(!Number.isInteger(limit)||limit<1||limit>50)throw publicCatalogError("商品分类分页大小必须是 1–50 的整数",400,"PRODUCT_CATEGORY_PAGE_LIMIT_INVALID");
  return limit;
}

export function normalizeProductLimit(value: string | null): number {
  if (!value) return 20;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw publicCatalogError("商品分页数量必须在 1 到 50 之间", 400, "PUBLIC_PRODUCT_PAGE_LIMIT_INVALID");
  }
  return limit;
}

export function encodeProductCursor(at: unknown, id: unknown): string {
  const timestamp = at instanceof Date ? at.toISOString() : String(at);
  if (timestamp.length > 80 || !Number.isFinite(new Date(timestamp).getTime())) {
    throw publicCatalogError("商品分页时间无效", 500, "PUBLIC_PRODUCT_CURSOR_TIMESTAMP_INVALID");
  }
  return Buffer.from(JSON.stringify({ v:1,at:timestamp,id:requirePublicProductId(String(id)) }), "utf8").toString("base64url");
}

export function decodeProductCursor(value: string | null): ProductCursor | null {
  if (!value) return null;
  try {
    if (value.length > 1_000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid cursor encoding");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const at = String(parsed.at || "");
    if (parsed.v !== 1 || at.length > 80 || !Number.isFinite(new Date(at).getTime())) {
      throw new Error("invalid cursor payload");
    }
    return { at,id:requirePublicProductId(String(parsed.id || "")) };
  } catch {
    throw publicCatalogError("商品分页游标无效", 400, "PUBLIC_PRODUCT_CURSOR_INVALID");
  }
}

export function encodeReviewCursor(review: PublicProductReview, productIdInput: string): string {
  const productId = requirePublicProductId(productIdInput);
  const reviewProductId = requirePublicProductId(review.product_id);
  const timestamp = String(review.published_at);
  if (reviewProductId !== productId || !PAGE_CURSOR_TIMESTAMP.test(timestamp)
    || !Number.isFinite(new Date(timestamp).getTime())) {
    throw publicCatalogError("评价分页游标来源无效", 500, "PUBLIC_PRODUCT_REVIEW_CURSOR_SOURCE_INVALID");
  }
  return Buffer.from(JSON.stringify({ v:1,scope:"public-product-reviews",product_id:productId,at:timestamp,id:requirePublicProductId(review.id) }), "utf8").toString("base64url");
}

export function decodeReviewCursor(value: string | null, productIdInput: string): { readonly at: string; readonly id: string } | null {
  if (!value) return null;
  const productId = requirePublicProductId(productIdInput);
  try {
    if (value.length > 1_000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid cursor encoding");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const at = String(parsed.at || "");
    const id = requirePublicProductId(String(parsed.id || ""));
    if (parsed.v !== 1 || parsed.scope !== "public-product-reviews" || parsed.product_id !== productId
      || !PAGE_CURSOR_TIMESTAMP.test(at) || !Number.isFinite(new Date(at).getTime())) throw new Error("invalid cursor payload");
    return { at,id };
  } catch {
    throw publicCatalogError("评价游标无效或不属于当前商品", 400, "INVALID_REVIEW_CURSOR");
  }
}

export function encodeVariantCursor(source: ProductVariantCursor, productIdInput: string): string {
  const productId = requirePublicProductId(productIdInput);
  const at = String(source.at);
  const id = requirePublicProductId(source.id);
  if (!PAGE_CURSOR_TIMESTAMP.test(at) || !Number.isFinite(new Date(at).getTime())) {
    throw publicCatalogError("规格分页游标来源无效", 500, "PUBLIC_PRODUCT_VARIANT_CURSOR_SOURCE_INVALID");
  }
  return Buffer.from(JSON.stringify({
    v:1,scope:"public-product-variants",product_id:productId,at,id,
  }), "utf8").toString("base64url");
}

export function decodeVariantCursor(value: string | null, productIdInput: string): ProductVariantCursor | null {
  if (!value) return null;
  const productId = requirePublicProductId(productIdInput);
  try {
    if (value.length > 1_000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid cursor encoding");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const at = String(parsed.at || "");
    const id = requirePublicProductId(String(parsed.id || ""));
    if (parsed.v !== 1 || parsed.scope !== "public-product-variants" || parsed.product_id !== productId
      || !PAGE_CURSOR_TIMESTAMP.test(at) || !Number.isFinite(new Date(at).getTime())) throw new Error("invalid cursor payload");
    return { at,id };
  } catch {
    throw publicCatalogError("规格游标无效或不属于当前商品", 400, "INVALID_VARIANT_CURSOR");
  }
}

export function normalizeSearchQuery(value: string | null): string {
  const query = String(value || "").normalize("NFKC").replace(/\s+/gu, " ").trim();
  const hasControlCharacter = [...query].some(character => {
    const code = character.codePointAt(0) || 0;
    return code <= 31 || code === 127;
  });
  if (!query || query.length > 80 || hasControlCharacter) {
    throw publicCatalogError("搜索关键词需要填写 1 到 80 个字符", 400, "DISCOVERY_SEARCH_QUERY_INVALID");
  }
  return query;
}

export function normalizeSearchType(value: string | null): SearchResourceType {
  const type = String(value || "all").trim().toLowerCase() as SearchResourceType;
  if (!SEARCH_TYPES.has(type)) {
    throw publicCatalogError("搜索类型不正确", 400, "DISCOVERY_SEARCH_TYPE_INVALID");
  }
  return type;
}

export function normalizeSearchLimit(value: string | null): number {
  if (!value) return 12;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
    throw publicCatalogError("分页数量无效", 400, "DISCOVERY_SEARCH_METRICS_INVALID");
  }
  return limit;
}

function searchCursorScope(query: string, type: SearchResourceType): string {
  return createHash("sha256").update(`${query}\u0000${type}`, "utf8").digest("base64url").slice(0,22);
}

export function encodeSearchCursor(item: SearchCandidate, query: string, type: SearchResourceType): string {
  const timestamp = String(item.sort_at);
  const resourceId = item.resource_id.trim().toLowerCase();
  if (!Number.isFinite(item.score) || timestamp.length > 80 || !Number.isFinite(new Date(timestamp).getTime())
    || !UUID_PATTERN.test(resourceId)) {
    throw publicCatalogError("搜索分页候选无效", 500, "DISCOVERY_SEARCH_CURSOR_SOURCE_INVALID");
  }
  return Buffer.from(JSON.stringify({
    v:1,scope:searchCursorScope(query,type),score:item.score,at:timestamp,
    type:item.resource_type,id:resourceId,
  }), "utf8").toString("base64url");
}

export function decodeSearchCursor(value: string | null, query: string, type: SearchResourceType): SearchCursor | null {
  if (!value) return null;
  try {
    if (value.length > 1_000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid cursor encoding");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const score = Number(parsed.score);
    const at = String(parsed.at || "");
    const resourceType = normalizeSearchType(String(parsed.type || ""));
    const id = String(parsed.id || "").trim().toLowerCase();
    const scope = String(parsed.scope || "");
    if (parsed.v !== 1 || scope !== searchCursorScope(query,type) || !Number.isFinite(score)
      || at.length > 80 || !Number.isFinite(new Date(at).getTime()) || resourceType === "all"
      || !UUID_PATTERN.test(id)) {
      throw new Error("invalid cursor");
    }
    return { scope,score,at,type:resourceType,id };
  } catch {
    throw publicCatalogError("搜索分页游标无效", 400, "DISCOVERY_SEARCH_CURSOR_INVALID");
  }
}

export function normalizeMarketLimit(value: string | null): number {
  if (!value) return 40;
  const limit = Number(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw publicCatalogError("市场分页数量必须在 1 到 50 之间", 400, "MARKET_EXPERIENCE_INVALID");
  }
  return limit;
}

export function encodeMarketCursor(version: MarketExperienceVersion, item: MarketExperienceItem): string {
  return Buffer.from(JSON.stringify({
    v:1,versionId:version.id,cacheVersion:version.cache_version,
    sortOrder:item.sort_order,id:item.id,
  }), "utf8").toString("base64url");
}

export function decodeMarketCursor(value: string | null): MarketCursor | null {
  if (!value) return null;
  try {
    if (value.length > 1_000 || !/^[A-Za-z0-9_-]+$/u.test(value)) throw new Error("invalid cursor encoding");
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Record<string, unknown>;
    const sortOrder = Number(parsed.sortOrder);
    const id = String(parsed.id || "").trim().toLowerCase();
    const versionId = String(parsed.versionId || "").trim().toLowerCase();
    const cacheVersion = String(parsed.cacheVersion || "").trim().toLowerCase();
    if (parsed.v !== 1 || !Number.isInteger(sortOrder) || sortOrder < 0
      || !UUID_PATTERN.test(id) || !UUID_PATTERN.test(versionId) || !UUID_PATTERN.test(cacheVersion)) {
      throw new Error("invalid cursor");
    }
    return { versionId,cacheVersion,sortOrder,id };
  } catch {
    throw publicCatalogError("市场分页游标不正确", 400, "MARKET_EXPERIENCE_CURSOR_INVALID");
  }
}

export function assertMarketCursorVersion(cursor: MarketCursor | null, version: MarketExperienceVersion): void {
  if (cursor && (cursor.versionId !== version.id || cursor.cacheVersion !== version.cache_version)) {
    throw publicCatalogError("市场发布版本已经变化，请重新读取", 409, "MARKET_EXPERIENCE_VERSION_CHANGED");
  }
}

export function latencyBucket(milliseconds: number): string {
  if (milliseconds < 100) return "lt_100ms";
  if (milliseconds < 300) return "lt_300ms";
  if (milliseconds < 1_000) return "lt_1s";
  return "gte_1s";
}
