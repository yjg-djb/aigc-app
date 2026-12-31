import type { ProductReviewCommerce } from "./product-review-commerce.ts";
import { isRelativeCatalogImageAddress } from "./catalog-image-address.ts";
import { DEFAULT_DESIGNER_COMMERCE_RULES, parseDesignerCommerceRules } from "./designer-commerce-rules.ts";
import { createHash } from "node:crypto";

import type { IdentityPrincipal } from "./account.ts";

export type ProductStatus = "draft" | "pending_review" | "active" | "rejected" | "archived" | "suspended";
export type MerchantProductListStatus = ProductStatus | "all";
export interface MerchantProductListCursor { readonly at:string;readonly id:string }
export interface MerchantProductListQuery { readonly status:MerchantProductListStatus;readonly cursor:MerchantProductListCursor|null;readonly limit:number;readonly query?:string }
export interface MerchantProductPage { readonly items:readonly MerchantProduct[];readonly nextCursor:string|null;readonly counts?:Readonly<Record<MerchantProductListStatus,number>> }
export type ProductReviewQueueStatus = Extract<ProductStatus,"pending_review"|"active"|"rejected"|"suspended">;
export interface ProductReviewQueueCursor { readonly at:string;readonly id:string }
// query: product name / SKU substring (plain strpos); storeId: one store's products only.
export interface ProductReviewQueueQuery { readonly status:ProductReviewQueueStatus;readonly query?:string;readonly storeId?:string;readonly cursor:ProductReviewQueueCursor|null;readonly limit:number }
export interface ProductReviewChangeDiffItem {
  readonly field: string;
  readonly label: string;
  readonly before: string;
  readonly after: string;
  readonly price_delta_pct?: number;
}
export interface ProductReviewVariantSummary {
  readonly id?: string;
  readonly name: string;
  readonly sku: string | null;
  readonly price: number;
  readonly stock?: number;
  readonly image_url?: string | null;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly sale_paused?: boolean;
}
export interface ProductReviewManufacturingProfileSummary {
  readonly status: "draft" | "active";
  readonly process: readonly string[];
  readonly materials: readonly string[];
}
export interface ProductReviewManufacturingBindingSummary {
  readonly status: "ready" | "blocked";
  readonly issues: readonly { readonly code: string; readonly message: string }[];
}
export interface ProductReviewQueueItem {
  readonly commerce_review: ProductReviewCommerce;
  readonly id:string;readonly store_id:string;readonly store_name:string;readonly sku:string|null;readonly name:string;readonly category:string;
  readonly description:string|null;readonly cover_url:string|null;readonly live_cover_url?:string|null;readonly gallery?:readonly string[];readonly base_price:number;readonly customizable:boolean;readonly status:ProductReviewQueueStatus;
  readonly submitted_at:string|null;readonly reviewed_at:string|null;readonly review_reason:string|null;readonly current_review_version_id:string|null;readonly updated_at:string;
  readonly variants?: readonly ProductReviewVariantSummary[];
  readonly manufacturing_profile?: ProductReviewManufacturingProfileSummary | null;
  readonly manufacturing_binding?: ProductReviewManufacturingBindingSummary;
  /** A reviewed change to a product that stays on sale in its approved version until this decision. */
  readonly change_request:boolean;
  readonly change_diff?: readonly ProductReviewChangeDiffItem[];
}
export interface ProductReviewQueuePage { readonly items:readonly ProductReviewQueueItem[];readonly nextCursor:string|null;readonly counts?:Readonly<Record<ProductReviewQueueStatus,number>> }
export interface ProductReviewMutationResult { readonly product:MerchantProduct;readonly replayed:boolean }
export interface ProductReviewBatchMutationResult { readonly batch:Readonly<Record<string,unknown>>;readonly items:readonly Readonly<Record<string,unknown>>[];readonly replayed:boolean }
export interface MerchantProduct {
  readonly id: string;readonly store_id: string;readonly sku: string|null;readonly name: string;readonly category: string;readonly category_id: string|null;
  readonly brand_id: string|null;readonly ip_license_id: string|null;
  readonly catalog_attributes: Readonly<Record<string,string|number|boolean>>;readonly resource_type: "product"|"template"|"element";
  readonly description: string|null;readonly cover_url: string|null;readonly gallery: readonly string[];readonly base_price: number;readonly currency: string;
  readonly delivery_min_days: number;readonly delivery_max_days: number;readonly after_sales_summary: string;readonly shipping_method: string;readonly shipping_fee: number;
  readonly price_version: string;readonly price_updated_at: string;readonly customizable: boolean;readonly customization_schema: Readonly<Record<string,unknown>>;
  readonly status: ProductStatus;readonly metadata: Readonly<Record<string,unknown>>;readonly submitted_at: string|null;readonly reviewed_at: string|null;
  readonly reviewed_by: string|null;readonly review_reason: string|null;readonly current_review_version_id: string|null;readonly approved_review_version_id: string|null;
  readonly latest_review_status?: "approved"|"rejected"|null;
  readonly created_at: string;readonly updated_at: string;readonly product_variants?: readonly ProductVariant[];readonly stores?: Readonly<Record<string,unknown>>|null;
  readonly review_version?: ProductReviewVersion|null;
  /** List rows only: the product's variants and their summed stock. */
  readonly variant_count?: number;readonly active_variant_count?: number;readonly stock_total?: number;
}
export interface ProductVariant {
  readonly id: string;readonly product_id: string;readonly name: string;readonly sku: string|null;readonly barcode: string|null;readonly image_url: string|null;
  readonly attributes: Readonly<Record<string,string>>;readonly price: number;readonly price_version: string;readonly price_updated_at: string;
  readonly stock: number;readonly low_stock_threshold: number;readonly weight_grams: number|null;readonly manufacturing_spec: Readonly<Record<string,unknown>>;
  readonly created_at: string;readonly updated_at: string;
  readonly review_status?: "pending_review";readonly review_version_id?: string;
}
export interface ProductVariantListCursor { readonly at:string;readonly id:string }
export interface ProductVariantListQuery { readonly cursor:ProductVariantListCursor|null;readonly limit:number }
export interface ProductVariantPage { readonly items:readonly ProductVariant[];readonly nextCursor:string|null }
export interface ProductVariantMutationResult<T> { readonly item:T;readonly replayed:boolean }
export interface ProductReviewVersion {
  readonly id: string;readonly product_id: string;readonly store_id: string;readonly version: number;readonly base_version_id: string|null;
  readonly status: "pending"|"approved"|"rejected"|"withdrawn";readonly snapshot: Readonly<Record<string,unknown>>;readonly submitted_by: string|null;
  readonly submitted_at: string;readonly reviewed_by: string|null;readonly reviewed_at: string|null;readonly review_reason: string|null;
}
export interface InventoryMovement {
  readonly id: string;readonly store_id: string;readonly product_id: string;readonly variant_id: string;readonly event_type: "initial"|"increase"|"decrease"|"deleted";
  readonly previous_stock: number|null;readonly new_stock: number|null;readonly delta: number;readonly source: string;readonly reason: string|null;
  readonly reference_type: string|null;readonly reference_id: string|null;readonly created_by: string|null;readonly metadata: Readonly<Record<string,unknown>>;readonly created_at: string;
}
export interface InventoryAlertResult {
  readonly summary: { readonly total:number;readonly out_of_stock:number;readonly critical:number;readonly low:number };
  readonly items: readonly InventoryAlertItem[];
}
export interface InventoryAlertItem { readonly product_id:string;readonly product_name:string;readonly product_sku:string|null;readonly variant_id:string;readonly variant_name:string;readonly variant_sku:string|null;readonly stock:number;readonly low_stock_threshold:number;readonly severity:"out_of_stock"|"critical"|"low" }
export interface InventoryAlertCursor { readonly id:string }
export interface InventoryAlertListQuery { readonly cursor:InventoryAlertCursor|null;readonly limit:number }
export interface InventoryAlertPage extends InventoryAlertResult { readonly nextCursor:string|null }
export interface InventoryMovementItem {
  readonly id:string;readonly product_id:string;readonly variant_id:string|null;readonly event_type:"initial"|"increase"|"decrease"|"deleted";
  readonly previous_stock:number|null;readonly new_stock:number|null;readonly delta:number;readonly source:string;readonly reason:string|null;
  readonly product_name:string;readonly variant_name:string;readonly variant_sku:string|null;readonly created_at:string;
}
export interface InventoryMovementCursor { readonly at:string;readonly id:string }
export interface InventoryMovementListQuery { readonly cursor:InventoryMovementCursor|null;readonly limit:number }
export interface InventoryMovementPage { readonly items:readonly InventoryMovementItem[];readonly nextCursor:string|null }
export interface ProductMutationInput {
  readonly idempotency_key: string;readonly expected_updated_at?: string;readonly payload: Readonly<Record<string,unknown>>;
}
export interface ProductVariantInput {
  readonly name: string;readonly sku: string|null;readonly barcode: string|null;readonly image_url: string|null;readonly attributes: Readonly<Record<string,string>>;
  readonly price: number;readonly stock: number;readonly low_stock_threshold: number;readonly weight_grams: number|null;readonly manufacturing_spec: Readonly<Record<string,unknown>>;
}
export interface ProductVariantGenerationInput {
  readonly candidates: readonly ProductVariantInput[];
  readonly idempotencyKey: string;
}
export interface ProductVariantGenerationResult {
  readonly items: readonly ProductVariant[];
  readonly skipped: number;
  readonly review_status?: "pending_review";
  readonly review_version_id?: string;
}
export interface ProductGovernanceRepository {
  ensurePrincipal(principal: IdentityPrincipal): Promise<void>;
  findActiveStore(accountId: string): Promise<{ readonly id:string;readonly owner_id:string;readonly name:string }|null>;
  /** Whether the store uses a platform-hosted photo (URL ending in photoPath) as a cover, in a gallery or in a design zone. */
  isProductPhotoInUse(storeId: string,photoPath: string): Promise<boolean>;
  findActiveProductCategory(categoryId:string):Promise<{readonly id:string;readonly name:string}|null>;
  findMerchantProduct(storeId: string,productId: string): Promise<MerchantProduct|null>;
  listMerchantProducts(actorId: string,storeId: string,query: MerchantProductListQuery): Promise<MerchantProductPage>;
  createProduct(storeId: string,actorId: string,input: ProductMutationInput): Promise<{ readonly product:MerchantProduct;readonly replayed:boolean }>;
  updateProduct(storeId: string,actorId: string,productId: string,input: ProductMutationInput): Promise<{ readonly product:MerchantProduct;readonly replayed:boolean }>;
  listVariants(actorId:string,storeId:string,productId:string,query:ProductVariantListQuery):Promise<ProductVariantPage>;
  createVariant(storeId: string,actorId: string,productId: string,input: ProductVariantInput,idempotencyKey: string): Promise<ProductVariantMutationResult<ProductVariant>>;
  generateVariants(storeId: string,actorId: string,productId: string,input: ProductVariantGenerationInput): Promise<ProductVariantMutationResult<ProductVariantGenerationResult>>;
  updateVariant(storeId: string,actorId: string,productId: string,variantId: string,input: ProductVariantInput,expectedUpdatedAt:string,idempotencyKey: string): Promise<ProductVariantMutationResult<ProductVariant>>;
  deleteVariant(storeId: string,actorId: string,productId: string,variantId: string,expectedUpdatedAt:string,idempotencyKey: string): Promise<ProductVariantMutationResult<{ readonly id:string }>>;
  listInventoryAlerts(actorId:string,storeId:string,query:InventoryAlertListQuery):Promise<InventoryAlertPage>;
  listInventoryMovements(actorId:string,storeId:string,query:InventoryMovementListQuery):Promise<InventoryMovementPage>;
  listReviewQueue(actorId:string,query:ProductReviewQueueQuery):Promise<ProductReviewQueuePage>;
  reviewProduct(actorId: string,productId: string,reviewVersionId: string,decision: "approve"|"reject",reason: string,idempotencyKey: string): Promise<ProductReviewMutationResult>;
  reviewProductsBatch(actorId: string,input: { readonly decision:"approve"|"reject";readonly reason:string;readonly idempotencyKey:string;readonly items:readonly { readonly product_id:string;readonly review_version_id:string }[] }): Promise<ProductReviewBatchMutationResult>;
}

const UUID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HTTPS_PATTERN=/^https:\/\/[^\s]{1,2039}$/iu;
export function productGovernanceError(message: string,statusCode=400,code="PRODUCT_INPUT_INVALID"): Error { return Object.assign(new Error(message),{ statusCode,code,expose:true }); }
export function requireProductUuid(value: unknown,label="标识"): string { const normalized=String(value ?? "").trim().toLowerCase();if (!UUID_PATTERN.test(normalized)) throw productGovernanceError(`${label}无效`,400,"PRODUCT_ID_INVALID");return normalized; }
function bounded(value: unknown,label: string,min: number,max: number,required=true): string|null { const result=String(value ?? "").trim();if ((required && result.length<min) || result.length>max) throw productGovernanceError(`${label}长度无效`);return result || null; }
function money(value: unknown,label: string): number { const result=Number(value);if (!Number.isFinite(result) || result<0 || result>99_999_999) throw productGovernanceError(`${label}无效`);return Math.round(result*100)/100; }
function nonnegativeInteger(value: unknown,label: string,max=1_000_000): number { const result=Number(value);if (!Number.isInteger(result) || result<0 || result>max) throw productGovernanceError(`${label}无效`);return result; }
function object(value: unknown): Record<string,unknown> { return value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : {}; }
const CANONICAL_VARIANT_ATTRIBUTE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  颜色: "color",
  主色: "color",
  色系: "color",
  color: "color",
  colour: "color",
  tone: "color",
  尺寸: "size",
  尺码: "size",
  size: "size",
  材质: "material",
  面料: "material",
  材质成分: "material",
  material: "material",
  型号: "model",
  适配型号: "model",
  model: "model",
});
export function canonicalVariantAttributeKey(rawKey: string): string {
  const trimmed = String(rawKey ?? "").trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  return Object.hasOwn(CANONICAL_VARIANT_ATTRIBUTE_KEYS, lower) ? CANONICAL_VARIANT_ATTRIBUTE_KEYS[lower]! : trimmed;
}
export function normalizeVariantAttributes(value: unknown): Record<string,string> {
  const result: Record<string, string> = {};
  for (const [rawKey, rawItem] of Object.entries(object(value))) {
    const key = canonicalVariantAttributeKey(rawKey);
    const val = String(rawItem ?? "").trim();
    if (!key || !val) continue;
    if (!(key in result)) result[key] = val;
  }
  return result;
}
function status(value: unknown): ProductStatus { const result=String(value || "draft") as ProductStatus;if (!["draft","pending_review","active","rejected","archived","suspended"].includes(result)) throw productGovernanceError("商品状态无效");return result; }
function optionalUuid(value:unknown,current:string|null|undefined,label:string):string|null { if(value===undefined)return current??null;if(value===null||String(value).trim()==="")return null;return requireProductUuid(value,label); }

function merchantProductCursorScope(actorId:string,storeId:string,statusValue:MerchantProductListStatus):string{
  return createHash("sha256").update(`merchant-products:${requireProductUuid(actorId,"账号")}:${requireProductUuid(storeId,"店铺")}:${statusValue}`).digest("hex");
}
function productCursorTimestamp(value:unknown,label:string):string{
  const timestamp=String(value??"").trim();
  if(timestamp.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?Z$/u.test(timestamp)||!Number.isFinite(new Date(timestamp).getTime()))throw new Error(`invalid ${label} cursor timestamp`);
  return timestamp;
}
export function encodeMerchantProductCursor(at:unknown,id:unknown,actorId:string,storeId:string,statusValue:MerchantProductListStatus):string{
  return Buffer.from(JSON.stringify({v:1,at:productCursorTimestamp(at,"merchant product"),id:requireProductUuid(id,"商品"),scope:merchantProductCursorScope(actorId,storeId,statusValue)}),"utf8").toString("base64url");
}
export function decodeMerchantProductCursor(value:unknown,actorId:string,storeId:string,statusValue:MerchantProductListStatus):MerchantProductListCursor|null{
  if(value==null||value==="")return null;
  try{
    const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");
    const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;
    if(parsed.v!==1||parsed.scope!==merchantProductCursorScope(actorId,storeId,statusValue))throw new Error("invalid");
    return{at:productCursorTimestamp(parsed.at,"merchant product"),id:requireProductUuid(parsed.id,"商品")};
  }catch{throw productGovernanceError("商家商品分页游标无效或与当前账号、店铺、状态筛选不匹配",400,"MERCHANT_PRODUCT_CURSOR_INVALID");}
}
export function normalizeMerchantProductListQuery(input:{readonly status:unknown;readonly cursor:unknown;readonly limit:unknown;readonly q?:unknown},actorId:string,storeId:string):MerchantProductListQuery{
  const statusValue=String(input.status||"all") as MerchantProductListStatus;
  if(!["all","draft","pending_review","active","rejected","archived","suspended"].includes(statusValue))throw productGovernanceError("商家商品状态筛选无效",400,"MERCHANT_PRODUCT_STATUS_INVALID");
  const rawLimit=input.limit==null||input.limit===""?"20":String(input.limit).trim();
  if(!/^[0-9]+$/u.test(rawLimit)){throw productGovernanceError("商家商品分页大小必须是 1–50 的整数",400,"MERCHANT_PRODUCT_PAGE_LIMIT_INVALID");}
  const limit=Number(rawLimit);if(!Number.isInteger(limit)||limit<1||limit>50)throw productGovernanceError("商家商品分页大小必须是 1–50 的整数",400,"MERCHANT_PRODUCT_PAGE_LIMIT_INVALID");
  // Plain substring search on the name or SKU (strpos, never a LIKE wildcard).
  const query=input.q==null?"":String(input.q).normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  if(query.length>80)throw productGovernanceError("商品搜索词过长",400,"MERCHANT_PRODUCT_QUERY_INVALID");
  return{status:statusValue,cursor:decodeMerchantProductCursor(input.cursor,actorId,storeId,statusValue),limit,...(query?{query}:{})};
}

function productVariantCursorScope(actorId:string,storeId:string,productId:string):string{
  return createHash("sha256").update(`merchant-product-variants:${requireProductUuid(actorId,"账号")}:${requireProductUuid(storeId,"店铺")}:${requireProductUuid(productId,"商品")}`).digest("hex");
}
export function encodeProductVariantCursor(at:unknown,id:unknown,actorId:string,storeId:string,productId:string):string{
  return Buffer.from(JSON.stringify({v:1,at:productCursorTimestamp(at,"product variant"),id:requireProductUuid(id,"规格"),scope:productVariantCursorScope(actorId,storeId,productId)}),"utf8").toString("base64url");
}
export function decodeProductVariantCursor(value:unknown,actorId:string,storeId:string,productId:string):ProductVariantListCursor|null{
  if(value==null||value==="")return null;
  try{
    const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");
    const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;
    if(parsed.v!==1||parsed.scope!==productVariantCursorScope(actorId,storeId,productId))throw new Error("invalid");
    return{at:productCursorTimestamp(parsed.at,"product variant"),id:requireProductUuid(parsed.id,"规格")};
  }catch{throw productGovernanceError("商品规格分页游标无效或与当前账号、店铺、商品不匹配",400,"PRODUCT_VARIANT_CURSOR_INVALID");}
}
export function normalizeProductVariantListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,storeId:string,productId:string):ProductVariantListQuery{
  const rawLimit=input.limit==null||input.limit===""?"20":String(input.limit).trim();
  if(!/^[0-9]+$/u.test(rawLimit))throw productGovernanceError("商品规格分页大小必须是 1–50 的整数",400,"PRODUCT_VARIANT_PAGE_LIMIT_INVALID");
  const limit=Number(rawLimit);if(!Number.isInteger(limit)||limit<1||limit>50)throw productGovernanceError("商品规格分页大小必须是 1–50 的整数",400,"PRODUCT_VARIANT_PAGE_LIMIT_INVALID");
  return{cursor:decodeProductVariantCursor(input.cursor,actorId,storeId,productId),limit};
}

function inventoryAlertCursorScope(actorId:string,storeId:string):string{
  return createHash("sha256").update(`merchant-inventory-alerts:${requireProductUuid(actorId,"账号")}:${requireProductUuid(storeId,"店铺")}`).digest("hex");
}
export function encodeInventoryAlertCursor(id:unknown,actorId:string,storeId:string):string{
  return Buffer.from(JSON.stringify({v:1,id:requireProductUuid(id,"规格"),scope:inventoryAlertCursorScope(actorId,storeId)}),"utf8").toString("base64url");
}
export function decodeInventoryAlertCursor(value:unknown,actorId:string,storeId:string):InventoryAlertCursor|null{
  if(value==null||value==="")return null;
  try{
    const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");
    const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;
    if(parsed.v!==1||parsed.scope!==inventoryAlertCursorScope(actorId,storeId))throw new Error("invalid");
    return{id:requireProductUuid(parsed.id,"规格")};
  }catch{throw productGovernanceError("库存预警分页游标无效或与当前账号、店铺不匹配",400,"INVENTORY_ALERT_CURSOR_INVALID");}
}
export function normalizeInventoryAlertListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,storeId:string):InventoryAlertListQuery{
  const rawLimit=input.limit==null||input.limit===""?"20":String(input.limit).trim();
  if(!/^[0-9]+$/u.test(rawLimit))throw productGovernanceError("库存预警分页大小必须是 1–50 的整数",400,"INVENTORY_ALERT_PAGE_LIMIT_INVALID");
  const limit=Number(rawLimit);if(!Number.isInteger(limit)||limit<1||limit>50)throw productGovernanceError("库存预警分页大小必须是 1–50 的整数",400,"INVENTORY_ALERT_PAGE_LIMIT_INVALID");
  return{cursor:decodeInventoryAlertCursor(input.cursor,actorId,storeId),limit};
}

function inventoryMovementCursorScope(actorId:string,storeId:string):string{
  return createHash("sha256").update(`merchant-inventory-movements:${requireProductUuid(actorId,"账号")}:${requireProductUuid(storeId,"店铺")}`).digest("hex");
}
export function encodeInventoryMovementCursor(at:unknown,id:unknown,actorId:string,storeId:string):string{
  return Buffer.from(JSON.stringify({v:1,at:productCursorTimestamp(at,"inventory movement"),id:requireProductUuid(id,"库存流水"),scope:inventoryMovementCursorScope(actorId,storeId)}),"utf8").toString("base64url");
}
export function decodeInventoryMovementCursor(value:unknown,actorId:string,storeId:string):InventoryMovementCursor|null{
  if(value==null||value==="")return null;
  try{
    const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");
    const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;
    if(parsed.v!==1||parsed.scope!==inventoryMovementCursorScope(actorId,storeId))throw new Error("invalid");
    return{at:productCursorTimestamp(parsed.at,"inventory movement"),id:requireProductUuid(parsed.id,"库存流水")};
  }catch{throw productGovernanceError("库存流水分页游标无效或与当前账号、店铺不匹配",400,"INVENTORY_MOVEMENT_CURSOR_INVALID");}
}
export function normalizeInventoryMovementListQuery(input:{readonly cursor:unknown;readonly limit:unknown},actorId:string,storeId:string):InventoryMovementListQuery{
  const rawLimit=input.limit==null||input.limit===""?"20":String(input.limit).trim();
  if(!/^[0-9]+$/u.test(rawLimit))throw productGovernanceError("库存流水分页大小必须是 1–50 的整数",400,"INVENTORY_MOVEMENT_PAGE_LIMIT_INVALID");
  const limit=Number(rawLimit);if(!Number.isInteger(limit)||limit<1||limit>50)throw productGovernanceError("库存流水分页大小必须是 1–50 的整数",400,"INVENTORY_MOVEMENT_PAGE_LIMIT_INVALID");
  return{cursor:decodeInventoryMovementCursor(input.cursor,actorId,storeId),limit};
}

export function requireProductVariantExpectedUpdatedAt(value:unknown):string{
  const timestamp=String(value??"").trim();
  if(timestamp.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?Z$/u.test(timestamp)||!Number.isFinite(new Date(timestamp).getTime()))throw productGovernanceError("规格版本无效，请刷新后重试",400,"PRODUCT_VARIANT_VERSION_INVALID");
  return timestamp;
}

function productReviewQueueCursorScope(actorId:string,statusValue:ProductReviewQueueStatus):string{
  return createHash("sha256").update(`admin-product-reviews:${requireProductUuid(actorId,"账号")}:${statusValue}`).digest("hex");
}
export function encodeProductReviewQueueCursor(at:unknown,id:unknown,actorId:string,statusValue:ProductReviewQueueStatus):string{
  return Buffer.from(JSON.stringify({v:1,at:productCursorTimestamp(at,"product review queue"),id:requireProductUuid(id,"商品"),scope:productReviewQueueCursorScope(actorId,statusValue)}),"utf8").toString("base64url");
}
export function decodeProductReviewQueueCursor(value:unknown,actorId:string,statusValue:ProductReviewQueueStatus):ProductReviewQueueCursor|null{
  if(value==null||value==="")return null;
  try{
    const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");
    const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;
    if(parsed.v!==1||parsed.scope!==productReviewQueueCursorScope(actorId,statusValue))throw new Error("invalid");
    return{at:productCursorTimestamp(parsed.at,"product review queue"),id:requireProductUuid(parsed.id,"商品")};
  }catch{throw productGovernanceError("商品审核队列分页游标无效或与当前管理员、状态筛选不匹配",400,"PRODUCT_REVIEW_QUEUE_CURSOR_INVALID");}
}
export function normalizeProductReviewQueueQuery(input:{readonly status:unknown;readonly cursor:unknown;readonly limit:unknown;readonly q?:unknown;readonly storeId?:unknown},actorId:string):ProductReviewQueueQuery{
  const statusValue=String(input.status||"pending_review") as ProductReviewQueueStatus;
  if(!["pending_review","active","rejected","suspended"].includes(statusValue))throw productGovernanceError("商品审核队列状态筛选无效",400,"PRODUCT_REVIEW_QUEUE_STATUS_INVALID");
  const rawLimit=input.limit==null||input.limit===""?"20":String(input.limit).trim();
  if(!/^[0-9]+$/u.test(rawLimit))throw productGovernanceError("商品审核队列分页大小必须是 1–50 的整数",400,"PRODUCT_REVIEW_QUEUE_PAGE_LIMIT_INVALID");
  const limit=Number(rawLimit);if(!Number.isInteger(limit)||limit<1||limit>50)throw productGovernanceError("商品审核队列分页大小必须是 1–50 的整数",400,"PRODUCT_REVIEW_QUEUE_PAGE_LIMIT_INVALID");
  const query=input.q==null?"":String(input.q).normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
  if(query.length>80)throw productGovernanceError("商品搜索词过长",400,"PRODUCT_REVIEW_QUERY_INVALID");
  const storeId=input.storeId==null||input.storeId===""?undefined:requireProductUuid(input.storeId,"店铺");
  return{status:statusValue,...(query?{query}:{}),...(storeId?{storeId}:{}),cursor:decodeProductReviewQueueCursor(input.cursor,actorId,statusValue),limit};
}

export function normalizeProductMutation(body: Record<string,unknown>,current?: MerchantProduct): ProductMutationInput {
  const idempotency_key=requireProductUuid(body.idempotency_key,"幂等键");const payload={ ...body };delete payload.idempotency_key;delete payload.expected_updated_at;
  const nextStatus=status(payload.status ?? current?.status ?? "draft");
  const normalized={
    sku:bounded(payload.sku ?? current?.sku,"SKU",0,80,false),name:bounded(payload.name ?? current?.name,"商品名称",2,120),
    category:bounded(payload.category ?? current?.category,"商品分类",1,80),category_id:payload.category_id ? requireProductUuid(payload.category_id,"商品分类") : current?.category_id || null,
    brand_id:optionalUuid(payload.brand_id,current?.brand_id,"商品品牌"),ip_license_id:optionalUuid(payload.ip_license_id,current?.ip_license_id,"IP 授权"),
    catalog_attributes:object(payload.catalog_attributes ?? current?.catalog_attributes),resource_type:["product","template","element"].includes(String(payload.resource_type ?? current?.resource_type)) ? String(payload.resource_type ?? current?.resource_type) : "product",
    description:bounded(payload.description ?? current?.description,"商品描述",0,2000,false),cover_url:bounded(payload.cover_url ?? current?.cover_url,"商品主图",0,2048,false),
    gallery:Array.isArray(payload.gallery) ? payload.gallery.map(String).slice(0,12) : current?.gallery || [],base_price:money(payload.base_price ?? current?.base_price,"商品价格"),
    currency:String(payload.currency ?? current?.currency ?? "CNY").toUpperCase().slice(0,3),delivery_min_days:nonnegativeInteger(payload.delivery_min_days ?? current?.delivery_min_days ?? 7,"最短交付天数",365),
    delivery_max_days:nonnegativeInteger(payload.delivery_max_days ?? current?.delivery_max_days ?? 14,"最长交付天数",365),after_sales_summary:String(payload.after_sales_summary ?? current?.after_sales_summary ?? "质量问题可申请售后复核").trim().slice(0,500),
    shipping_method:String(payload.shipping_method ?? current?.shipping_method ?? "标准可追踪配送").trim().slice(0,120),shipping_fee:money(payload.shipping_fee ?? current?.shipping_fee ?? 0,"运费"),
    customizable:payload.customizable===undefined ? current?.customizable!==false : payload.customizable===true,customization_schema:object(payload.customization_schema ?? current?.customization_schema),
    status:nextStatus,metadata:object(payload.metadata ?? current?.metadata),
  };
  if (!current && normalized.customizable && !Object.hasOwn(normalized.customization_schema, "commerce_rules")) {
    normalized.customization_schema = { ...normalized.customization_schema, commerce_rules: { ...DEFAULT_DESIGNER_COMMERCE_RULES } };
  }
  if (payload.customization_schema !== undefined && Object.hasOwn(normalized.customization_schema, "commerce_rules")) {
    try { parseDesignerCommerceRules(normalized.customization_schema.commerce_rules); }
    catch (error) {
      if (!(error instanceof Error) || !["AI_DESIGNER_PURCHASE_RULES_INVALID", "AI_DESIGNER_PURCHASE_RULES_REQUIRED"].includes(String((error as Error & { code?: string }).code))) throw error;
      throw productGovernanceError("定制计价规则无效：请选择有效方式、填写范围，费用须为 0 至 100000000 的整数分", 400, "PRODUCT_COMMERCE_RULES_INVALID");
    }
  }
  if (normalized.delivery_max_days<normalized.delivery_min_days) throw productGovernanceError("最长交付天数不能小于最短交付天数");
  if (normalized.cover_url && !HTTPS_PATTERN.test(normalized.cover_url)) throw productGovernanceError("商品主图必须使用 HTTPS 地址",400,"PRODUCT_URL_INVALID");
  if (nextStatus==="pending_review" && (!normalized.cover_url || normalized.base_price<=0 || !normalized.description)) throw productGovernanceError("提交审核前须填写主图、有效价格和商品描述",400,"PRODUCT_PUBLISH_INCOMPLETE");
  const reviewedInputKeys=new Set(["sku","name","category","category_id","brand_id","ip_license_id","catalog_attributes","resource_type","description","cover_url","gallery","base_price","currency","shipping_fee","customizable","customization_schema","metadata"]);
  if (current?.status==="pending_review" && nextStatus==="pending_review" && Object.keys(payload).some(key=>reviewedInputKeys.has(key))) throw productGovernanceError("待审核商品不能直接修改，请先撤回为草稿",409,"PRODUCT_REVIEW_LOCKED");
  return { idempotency_key,expected_updated_at:body.expected_updated_at ? String(body.expected_updated_at) : undefined,payload:normalized };
}

function assertAllowedVariantImageUrl(image: string | null): void {
  if (!image) return;
  if (isRelativeCatalogImageAddress(image)) return;
  if (!HTTPS_PATTERN.test(image)) throw productGovernanceError("规格图片必须使用 HTTPS 地址", 400, "PRODUCT_URL_INVALID");
  const rawAllowlist = process.env.AI_TRY_ON_IMAGE_ALLOWED_ORIGINS?.trim();
  if (!rawAllowlist) return;
  let parsed: URL;
  try { parsed = new URL(image); } catch { throw productGovernanceError("规格图片地址格式无效", 400, "PRODUCT_URL_INVALID"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.hash) {
    throw productGovernanceError("规格图片必须使用受信任的 HTTPS 地址", 400, "PRODUCT_URL_INVALID");
  }
  const allowedOrigins = new Set(
    rawAllowlist.split(",").map(item => item.trim()).filter(Boolean).flatMap(item => {
      try { return [new URL(item).origin]; } catch { return []; }
    }),
  );
  if (allowedOrigins.size > 0 && !allowedOrigins.has(parsed.origin)) {
    throw productGovernanceError("规格图片域名不在平台允许的受信任资源源站列表中，请通过后台上传图片", 400, "PRODUCT_IMAGE_ORIGIN_UNALLOWED");
  }
}

export function normalizeVariant(body: Record<string,unknown>): ProductVariantInput {
  const image=bounded(body.image_url,"规格图片",0,2048,false);assertAllowedVariantImageUrl(image);
  const rawSpec = object(body.manufacturing_spec);
  const { process: _deadProcess, ...cleanSpec } = rawSpec;
  void _deadProcess;
  return { name:bounded(body.name,"规格名称",1,100) || "规格",sku:bounded(body.sku,"规格 SKU",0,80,false),barcode:bounded(body.barcode,"条码",0,80,false),image_url:image,
    attributes:normalizeVariantAttributes(body.attributes),price:money(body.price,"规格价格"),stock:nonnegativeInteger(body.stock,"库存"),low_stock_threshold:nonnegativeInteger(body.low_stock_threshold ?? 5,"低库存阈值"),
    weight_grams:body.weight_grams===null || body.weight_grams===undefined ? null : nonnegativeInteger(body.weight_grams,"重量",10_000_000),manufacturing_spec:cleanSpec };
}

export function normalizeVariantGeneration(body: Record<string,unknown>): ProductVariantGenerationInput {
  const rawAxes=Array.isArray(body.axes)?body.axes:[];
  if(rawAxes.length<1||rawAxes.length>3)throw productGovernanceError("规格组合需要设置 1 到 3 个销售属性");
  const usedKeys=new Set<string>();
  const axes=rawAxes.map((value,index)=>{
    const axis=object(value),key=canonicalVariantAttributeKey(String(axis.key||"")),label=String(axis.label||"").trim();
    const values=[...new Set((Array.isArray(axis.values)?axis.values:[]).map(item=>String(item??"").trim()).filter(Boolean))];
    if(!key||key.length>40||!label||label.length>40)throw productGovernanceError(`第 ${index+1} 个销售属性的名称不正确`);
    if(usedKeys.has(key))throw productGovernanceError(`销售属性“${label}”重复`);
    if(!values.length||values.length>20||values.some(item=>item.length>50))throw productGovernanceError(`销售属性“${label}”需要填写 1 到 20 个有效选项`);
    usedKeys.add(key);return{key,label,values};
  });
  const combinationCount=axes.reduce((count,axis)=>count*axis.values.length,1);
  if(combinationCount>100)throw productGovernanceError("单次最多生成 100 个规格组合");
  const skuPrefix=String(body.sku_prefix||"SKU").trim().replace(/\s+/gu,"-").slice(0,88)||"SKU";
  let combinations:Record<string,string>[]=[{}];
  for(const axis of axes)combinations=combinations.flatMap(attributes=>axis.values.map(value=>({...attributes,[axis.key]:value})));
  const candidates=combinations.map((attributes,index)=>normalizeVariant({
    name:axes.map(axis=>attributes[axis.key]).join(" / "),sku:`${skuPrefix}-${String(index+1).padStart(3,"0")}`,barcode:null,
    image_url:body.image_url,attributes,manufacturing_spec:body.manufacturing_spec,price:body.price,stock:body.stock,
    low_stock_threshold:body.low_stock_threshold,weight_grams:body.weight_grams,
  }));
  return{candidates,idempotencyKey:requireProductUuid(body.idempotency_key,"幂等键")};
}

export function variantAttributeSignature(attributes:Readonly<Record<string,string>>):string{
  return Object.entries(normalizeVariantAttributes(attributes)).sort(([left],[right])=>left.localeCompare(right,"zh-CN")).map(([key,value])=>`${key}=${value}`).join("|");
}

/** Rule 2: Active product edits within ±20% price and/or shipping/fulfillment metadata apply review-free. */
export const PRODUCT_EXEMPT_PRICE_CHANGE_RATIO = 0.2;
export type ProductEditReviewTier = "exempt" | "review_required";
export interface ProductEditTierDecision {
  readonly tier: ProductEditReviewTier;
  readonly changedFields: readonly string[];
  readonly reviewRequiredFields: readonly string[];
  readonly priceDeltaRatio: number | null;
}

const COMPLIANCE_REVIEW_FIELDS = [
  "sku", "name", "category", "category_id", "brand_id", "ip_license_id",
  "catalog_attributes", "resource_type", "description", "cover_url", "gallery",
  "currency", "customizable", "customization_schema", "metadata",
] as const;

const EXEMPT_OPERATION_FIELDS = [
  "delivery_min_days", "delivery_max_days", "after_sales_summary",
  "shipping_method", "shipping_fee",
] as const;

export function classifyProductEditReviewTier(
  current: Pick<MerchantProduct, "sku" | "name" | "category" | "category_id" | "brand_id" | "ip_license_id" | "catalog_attributes" | "resource_type" | "description" | "cover_url" | "gallery" | "base_price" | "currency" | "delivery_min_days" | "delivery_max_days" | "after_sales_summary" | "shipping_method" | "shipping_fee" | "customizable" | "customization_schema" | "metadata">,
  next: Readonly<Record<string, unknown>>,
  baselineApprovedPrice?: number | null,
): ProductEditTierDecision {
  const currentRecord = current as unknown as Record<string, unknown>;
  const changedFields: string[] = [];
  const reviewRequiredFields: string[] = [];

  for (const field of COMPLIANCE_REVIEW_FIELDS) {
    if (JSON.stringify(canonical(next[field] ?? null)) !== JSON.stringify(canonical(currentRecord[field] ?? null))) {
      changedFields.push(field);
      reviewRequiredFields.push(field);
    }
  }
  for (const field of EXEMPT_OPERATION_FIELDS) {
    if (JSON.stringify(canonical(next[field] ?? null)) !== JSON.stringify(canonical(currentRecord[field] ?? null))) {
      changedFields.push(field);
    }
  }
  const currentPrice = Number(current.base_price ?? 0);
  // Explicit null means the authoritative DB confirmed no approved baseline snapshot exists yet;
  // require review on price edits so consecutive edits cannot cumulatively bypass ±20%.
  const missingApprovedBaseline = baselineApprovedPrice === null;
  const referencePrice = baselineApprovedPrice !== undefined
    ? (baselineApprovedPrice !== null && Number.isFinite(baselineApprovedPrice) && baselineApprovedPrice > 0 ? baselineApprovedPrice : 0)
    : currentPrice;
  const nextPrice = Number(next.base_price ?? currentPrice);
  let priceDeltaRatio: number | null = null;
  if (nextPrice !== currentPrice) {
    changedFields.push("base_price");
    if (missingApprovedBaseline || referencePrice <= 0 || nextPrice <= 0) {
      reviewRequiredFields.push("base_price");
    } else {
      priceDeltaRatio = Math.abs(nextPrice - referencePrice) / referencePrice;
      if (priceDeltaRatio > PRODUCT_EXEMPT_PRICE_CHANGE_RATIO + 1e-9) {
        reviewRequiredFields.push("base_price");
      }
    }
  }

  return {
    tier: reviewRequiredFields.length > 0 ? "review_required" : "exempt",
    changedFields,
    reviewRequiredFields,
    priceDeltaRatio,
  };
}

const VARIANT_COMPLIANCE_FIELDS = ["name", "sku", "barcode", "image_url", "attributes", "weight_grams", "manufacturing_spec"] as const;

export function classifyVariantEditReviewTier(
  current: Pick<ProductVariant, "name" | "sku" | "barcode" | "image_url" | "attributes" | "price" | "stock" | "low_stock_threshold" | "weight_grams" | "manufacturing_spec">,
  next: Pick<ProductVariantInput, "name" | "sku" | "barcode" | "image_url" | "attributes" | "price" | "stock" | "low_stock_threshold" | "weight_grams" | "manufacturing_spec">,
  baselineApprovedPrice?: number | null,
): ProductEditTierDecision {
  const changedFields: string[] = [];
  const reviewRequiredFields: string[] = [];
  const compareVal = (field: typeof VARIANT_COMPLIANCE_FIELDS[number], source: Record<string, unknown>) => {
    if (field === "manufacturing_spec") {
      const { process: _deadProcess, ...cleaned } = stripVariantSaleControlKeys((source[field] as Record<string, unknown>) || {});
      void _deadProcess;
      return cleaned;
    }
    if (field === "attributes") return normalizeVariantAttributes(source[field]);
    return source[field] ?? null;
  };

  for (const field of VARIANT_COMPLIANCE_FIELDS) {
    const prev = compareVal(field, current as unknown as Record<string, unknown>);
    const curr = compareVal(field, next as unknown as Record<string, unknown>);
    if (JSON.stringify(canonical(prev)) !== JSON.stringify(canonical(curr))) {
      changedFields.push(field);
      reviewRequiredFields.push(field);
    }
  }
  if (current.stock !== next.stock) changedFields.push("stock");
  if (current.low_stock_threshold !== next.low_stock_threshold) changedFields.push("low_stock_threshold");
  if (Boolean(current.manufacturing_spec?.sale_paused === true) !== Boolean(next.manufacturing_spec?.sale_paused === true)) {
    changedFields.push("sale_paused");
  }
  const currentPrice = Number(current.price ?? 0);
  const missingApprovedBaseline = baselineApprovedPrice === null;
  const referencePrice = baselineApprovedPrice !== undefined
    ? (baselineApprovedPrice !== null && Number.isFinite(baselineApprovedPrice) && baselineApprovedPrice > 0 ? baselineApprovedPrice : 0)
    : currentPrice;
  const nextPrice = Number(next.price ?? currentPrice);
  let priceDeltaRatio: number | null = null;
  if (nextPrice !== currentPrice) {
    changedFields.push("price");
    if (missingApprovedBaseline || referencePrice <= 0 || nextPrice <= 0) {
      reviewRequiredFields.push("price");
    } else {
      priceDeltaRatio = Math.abs(nextPrice - referencePrice) / referencePrice;
      if (priceDeltaRatio > PRODUCT_EXEMPT_PRICE_CHANGE_RATIO + 1e-9) {
        reviewRequiredFields.push("price");
      }
    }
  }
  return {
    tier: reviewRequiredFields.length > 0 ? "review_required" : "exempt",
    changedFields,
    reviewRequiredFields,
    priceDeltaRatio,
  };
}

export interface ProductReviewDiffComparable {
  readonly sku: string | null;
  readonly name: string;
  readonly category: string;
  readonly category_id?: string | null;
  readonly brand_id?: string | null;
  readonly ip_license_id?: string | null;
  readonly resource_type?: string | null;
  readonly currency?: string | null;
  readonly description: string | null;
  readonly cover_url: string | null;
  readonly gallery?: readonly string[] | null;
  readonly base_price: number;
  readonly customizable: boolean;
  readonly customization_schema?: Readonly<Record<string, unknown>> | null;
  readonly catalog_attributes?: Readonly<Record<string, unknown>> | null;
  readonly metadata?: Readonly<Record<string, unknown>> | null;
  readonly variants?: readonly { readonly id?: string; readonly name?: string; readonly sku?: string | null; readonly price?: number }[] | null;
}

export function buildProductReviewChangeDiff(
  live: ProductReviewDiffComparable,
  proposed: ProductReviewDiffComparable,
): readonly ProductReviewChangeDiffItem[] {
  const diffs: ProductReviewChangeDiffItem[] = [];
  if (live.name !== proposed.name) diffs.push({ field: "name", label: "商品名称", before: live.name, after: proposed.name });
  if ((live.sku ?? "") !== (proposed.sku ?? "")) diffs.push({ field: "sku", label: "商品 SKU", before: live.sku || "无", after: proposed.sku || "无" });
  if (live.category !== proposed.category || (live.category_id ?? null) !== (proposed.category_id ?? null)) {
    diffs.push({ field: "category", label: "商品分类", before: live.category || "未设", after: proposed.category || "未设" });
  }
  if (live.base_price !== proposed.base_price) {
    const pct = live.base_price > 0 ? Math.round(((proposed.base_price - live.base_price) / live.base_price) * 1000) / 10 : undefined;
    diffs.push({
      field: "base_price",
      label: "商品价格",
      before: `¥${live.base_price.toFixed(2)}`,
      after: `¥${proposed.base_price.toFixed(2)}`,
      ...(pct !== undefined ? { price_delta_pct: pct } : {}),
    });
  }
  if ((live.currency ?? "CNY") !== (proposed.currency ?? "CNY")) {
    diffs.push({ field: "currency", label: "结算币种", before: live.currency || "CNY", after: proposed.currency || "CNY" });
  }
  if ((live.resource_type ?? "product") !== (proposed.resource_type ?? "product")) {
    diffs.push({ field: "resource_type", label: "商品类型", before: live.resource_type || "product", after: proposed.resource_type || "product" });
  }
  if ((live.brand_id ?? null) !== (proposed.brand_id ?? null)) {
    diffs.push({ field: "brand_id", label: "品牌绑定", before: live.brand_id ? `品牌 ${live.brand_id.slice(0, 8)}` : "未绑定", after: proposed.brand_id ? `品牌 ${proposed.brand_id.slice(0, 8)}` : "未绑定" });
  }
  if ((live.ip_license_id ?? null) !== (proposed.ip_license_id ?? null)) {
    diffs.push({ field: "ip_license_id", label: "IP 授权", before: live.ip_license_id ? `授权 ${live.ip_license_id.slice(0, 8)}` : "未绑定", after: proposed.ip_license_id ? `授权 ${proposed.ip_license_id.slice(0, 8)}` : "未绑定" });
  }
  if ((live.description ?? "").trim() !== (proposed.description ?? "").trim()) {
    diffs.push({ field: "description", label: "商品描述", before: (live.description ?? "").slice(0, 80) || "空", after: (proposed.description ?? "").slice(0, 80) || "空" });
  }
  if ((live.cover_url ?? "") !== (proposed.cover_url ?? "")) {
    diffs.push({ field: "cover_url", label: "商品主图", before: live.cover_url ? "原主图" : "无", after: proposed.cover_url ? "新主图" : "无" });
  }
  if (live.gallery !== undefined || proposed.gallery !== undefined) {
    const prevGallery = live.gallery ?? [], nextGallery = proposed.gallery ?? [];
    if (JSON.stringify(canonical(prevGallery)) !== JSON.stringify(canonical(nextGallery))) {
      diffs.push({ field: "gallery", label: "商品图集", before: `${prevGallery.length} 张`, after: `${nextGallery.length} 张` });
    }
  }
  if (live.customizable !== proposed.customizable) {
    diffs.push({ field: "customizable", label: "定制能力", before: live.customizable ? "支持定制" : "标准商品", after: proposed.customizable ? "支持定制" : "标准商品" });
  }
  if (live.customization_schema !== undefined || proposed.customization_schema !== undefined) {
    const prevSchema = live.customization_schema ?? {}, nextSchema = proposed.customization_schema ?? {};
    const prevCommerce = Object.hasOwn(prevSchema, "commerce_rules") ? prevSchema.commerce_rules : null;
    const nextCommerce = Object.hasOwn(nextSchema, "commerce_rules") ? nextSchema.commerce_rules : null;
    if (JSON.stringify(canonical(prevCommerce)) !== JSON.stringify(canonical(nextCommerce))) {
      let before = summarizeCommerceRulesForDiff(prevCommerce);
      let after = summarizeCommerceRulesForDiff(nextCommerce);
      if (before === after) {
        before = summarizeCommerceRulesForDiff(prevCommerce, true);
        after = summarizeCommerceRulesForDiff(nextCommerce, true);
      }
      diffs.push({ field: "commerce_rules", label: "定制计价规则", before, after });
    }
    const { commerce_rules: _prevCommerceRules, ...prevRest } = prevSchema;
    const { commerce_rules: _nextCommerceRules, ...nextRest } = nextSchema;
    void _prevCommerceRules;
    void _nextCommerceRules;
    if (JSON.stringify(canonical(prevRest)) !== JSON.stringify(canonical(nextRest))) {
      diffs.push({ field: "customization_schema", label: "定制规则配置", before: `${Object.keys(prevRest).length} 项配置`, after: `${Object.keys(nextRest).length} 项配置` });
    }
  }
  if (live.catalog_attributes !== undefined || proposed.catalog_attributes !== undefined) {
    const prevAttr = live.catalog_attributes ?? {}, nextAttr = proposed.catalog_attributes ?? {};
    if (JSON.stringify(canonical(prevAttr)) !== JSON.stringify(canonical(nextAttr))) {
      diffs.push({ field: "catalog_attributes", label: "类目属性", before: `${Object.keys(prevAttr).length} 项属性`, after: `${Object.keys(nextAttr).length} 项属性` });
    }
  }
  if (live.metadata !== undefined || proposed.metadata !== undefined) {
    const prevMeta = live.metadata ?? {}, nextMeta = proposed.metadata ?? {};
    if (JSON.stringify(canonical(prevMeta)) !== JSON.stringify(canonical(nextMeta))) {
      diffs.push({ field: "metadata", label: "扩展元数据", before: `${Object.keys(prevMeta).length} 项`, after: `${Object.keys(nextMeta).length} 项` });
    }
  }
  if (live.variants !== undefined && proposed.variants !== undefined) {
    const prevVariants = live.variants ?? [];
    const nextVariants = proposed.variants ?? [];
    const liveIds = new Set(prevVariants.map(item => String(item.id ?? "")).filter(Boolean));
    const added = nextVariants.filter(item => item.id && !liveIds.has(String(item.id)));
    if (added.length > 0 || prevVariants.length !== nextVariants.length) {
      const addedNames = added.slice(0, 3).map(item => item.name || item.sku || "新规格").join("、");
      diffs.push({
        field: "variants",
        label: "商品规格",
        before: `${prevVariants.length} 个在售规格`,
        after: added.length > 0
          ? `${nextVariants.length} 个规格（新增 ${added.length} 个${addedNames ? `：${addedNames}${added.length > 3 ? "等" : ""}` : ""}）`
          : `${nextVariants.length} 个规格`,
      });
    }
  }
  return diffs;
}

function formatMinorYuan(minor: number): string {
  return `¥${(minor / 100).toFixed(2)}`;
}

function summarizeCommerceRulesForDiff(value: unknown, includeScope = false): string {
  if (value == null) return "未配置";
  try {
    const rules = parseDesignerCommerceRules(value);
    const rp = rules.realtime_pricing;
    let summary = "";
    if (rules.mode === "included") {
      summary = "售价已含定制费";
    } else if (rules.mode === "fixed") {
      summary = `固定定制费 ${formatMinorYuan(rules.fee_minor)}`;
    } else if (rules.mode === "realtime") {
      const fallback = rp?.fallback_mode === "fixed"
        ? `固定 ${formatMinorYuan(rp.fallback_fee_minor)}`
        : "售价已含";
      summary = `实时定制计价（对买家生效，兜底：${fallback}）`;
    } else {
      summary = "暂不支持定制购买";
    }
    if (rp) {
      const details: string[] = [];
      if (rules.mode !== "realtime" && !rp.customer_visible) {
        details.push("后台影子试算中");
      }
      const craftEntries = Object.entries(rp.craft_fees_minor);
      if (craftEntries.length > 0) {
        const preview = craftEntries.slice(0, 3).map(([k, fee]) => `${k} ${formatMinorYuan(fee)}`).join("、");
        details.push(`工艺费：${preview}${craftEntries.length > 3 ? ` 等 ${craftEntries.length} 项` : ""}`);
      }
      if (rp.area_tiers_minor) {
        details.push(
          `面积阶梯 ${formatMinorYuan(rp.area_tiers_minor.small)}/${formatMinorYuan(rp.area_tiers_minor.medium)}/${formatMinorYuan(rp.area_tiers_minor.large)}`,
        );
      }
      if (rp.lettering) {
        details.push(`刻字含 ${rp.lettering.included_chars} 字、超出 ${formatMinorYuan(rp.lettering.extra_char_minor)}/字`);
      }
      if (details.length > 0) {
        summary = `${summary}（${details.join("；")}）`;
      }
    }
    if (includeScope && rules.scope) {
      summary = `${summary} · 范围：${rules.scope.slice(0, 40)}`;
    }
    return summary;
  } catch {
    return "计价规则格式异常";
  }
}

/** Sale-pause flags stored in manufacturing_spec never alter compliance or AI template compatibility. */
export function stripVariantSaleControlKeys(spec: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
  const { sale_paused: _paused, pre_pause_stock: _preStock, ...rest } = spec;
  void _paused;
  void _preStock;
  return rest;
}

function canonical(value: unknown): unknown { if (Array.isArray(value)) return value.map(canonical);if (!value || typeof value!=="object") return value;return Object.fromEntries(Object.keys(value as Record<string,unknown>).sort().filter(key=>key!=="idempotency_key" && (value as Record<string,unknown>)[key]!==undefined).map(key=>[key,canonical((value as Record<string,unknown>)[key])])); }
export function productMutationFingerprint(action: string,storeId: string,productId: string|null,payload: unknown): string { return createHash("sha256").update(JSON.stringify(canonical({ action,store_id:storeId,product_id:productId,payload }))).digest("hex"); }
export function buildProductReviewSnapshot(product: MerchantProduct,variants: readonly ProductVariant[],template: unknown): Readonly<Record<string,unknown>> {
  const { product_variants:_variants,stores:_stores,review_version:_review,...evidence }=product;void _variants;void _stores;void _review;
  return { product:canonical(evidence),variants:variants.map(item=>canonical(item)),template:canonical(template ?? null) };
}
