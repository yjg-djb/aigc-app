import { randomUUID } from "node:crypto";
import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import { buildProductReviewCommerce } from "../../context/product-review-commerce.ts";
import { evaluateManufacturingBinding, type ManagedProduct, type ManufacturingProfile, type ProductTemplate } from "../../context/merchant-catalog.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { storeAccountPredicate } from "./management-store-scope.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import {
  buildProductReviewChangeDiff,
  buildProductReviewSnapshot,
  classifyProductEditReviewTier,
  classifyVariantEditReviewTier,
  encodeInventoryAlertCursor,
  encodeInventoryMovementCursor,
  encodeMerchantProductCursor,
  encodeProductVariantCursor,
  encodeProductReviewQueueCursor,
  productGovernanceError,
  productMutationFingerprint,
  stripVariantSaleControlKeys,
  variantAttributeSignature,
  type MerchantProduct,
  type ProductGovernanceRepository,
  type ProductReviewManufacturingBindingSummary,
  type ProductReviewManufacturingProfileSummary,
  type ProductReviewQueueItem,
  type ProductReviewVersion,
  type ProductVariant,
  type ProductVariantInput,
  type ProductVariantGenerationInput,
  type ProductVariantGenerationResult,
  type ProductVariantMutationResult,
} from "../../context/product-governance.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";

type Row=Record<string,unknown>;
function first<T extends object>(result:{ readonly rows:readonly T[] }): T|null { return result.rows[0] ?? null; }
function object(value:unknown): Record<string,unknown> { return value && typeof value==="object" && !Array.isArray(value) ? value as Record<string,unknown> : {}; }
function list(value:unknown): string[] { return Array.isArray(value) ? value.map(String) : []; }
function iso(value:unknown): string { return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString(); }
function optionalIso(value:unknown): string|null { return value ? iso(value) : null; }
function number(value:unknown): number { return Number(value ?? 0); }
const MERCHANT_PRODUCT_LIST_BASE_PROJECTION=`p.id,p.store_id,p.sku,p.name,p.category,p.category_id,p.brand_id,p.ip_license_id,p.catalog_attributes,p.resource_type,p.description,p.cover_url,p.gallery,p.base_price,p.currency,p.delivery_min_days,p.delivery_max_days,p.after_sales_summary,p.shipping_method,p.shipping_fee,p.price_version,p.price_updated_at,p.customizable,p.customization_schema,p.status,p.metadata,p.submitted_at,p.reviewed_at,p.reviewed_by,p.review_reason,p.current_review_version_id,p.approved_review_version_id,p.created_at,p.updated_at,to_char(p.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_updated_at,(select count(*)::integer from product_variants lv where lv.product_id=p.id) variant_count,(select count(*)::integer from product_variants lv where lv.product_id=p.id and coalesce(lv.manufacturing_spec->>'sale_paused','false')<>'true') active_variant_count,(select coalesce(sum(lv.stock),0)::integer from product_variants lv where lv.product_id=p.id) stock_total`;
const LATEST_REVIEW_STATUS_SUBQUERY=`(select v.status from product_review_versions v where v.product_id=p.id and v.status in ('approved','rejected') order by v.reviewed_at desc nulls last,v.version desc,v.id desc limit 1) latest_review_status`;
const PRODUCT_REVIEW_QUEUE_PROJECTION=`p.id,p.store_id,s.name store_name,s.status store_status,s.qualification_type store_qualification_type,s.qualification_expires_at store_qualification_expires_at,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,sku}') else p.sku end sku,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,name}') else p.name end name,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,category}') else p.category end category,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,category_id}') else p.category_id::text end category_id,case when r.status='pending' and (r.snapshot -> 'product') ? 'brand_id' then (r.snapshot #>> '{product,brand_id}') else p.brand_id::text end brand_id,case when r.status='pending' and (r.snapshot -> 'product') ? 'ip_license_id' then (r.snapshot #>> '{product,ip_license_id}') else p.ip_license_id::text end ip_license_id,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,resource_type}') else p.resource_type end resource_type,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,currency}') else p.currency end currency,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,description}') else p.description end description,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,cover_url}') else p.cover_url end cover_url,case when (p.status='active' and r.status='pending') then coalesce(r.snapshot #> '{product,gallery}','[]'::jsonb) else p.gallery end gallery,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,base_price}')::numeric else p.base_price end base_price,p.delivery_min_days,p.delivery_max_days,p.shipping_fee,p.shipping_method,case when (p.status='active' and r.status='pending') then (r.snapshot #>> '{product,customizable}')::boolean else p.customizable end customizable,case when r.status='pending' and (r.snapshot #> '{product,customization_schema}') is not null then r.snapshot #> '{product,customization_schema}' else coalesce(p.customization_schema,'{}'::jsonb) end customization_schema,case when r.status='pending' and (r.snapshot #> '{product,catalog_attributes}') is not null then r.snapshot #> '{product,catalog_attributes}' else coalesce(p.catalog_attributes,'{}'::jsonb) end catalog_attributes,case when (p.status='active' and r.status='pending') then coalesce(r.snapshot #> '{product,metadata}','{}'::jsonb) else p.metadata end metadata,p.sku live_sku,p.name live_name,p.category live_category,p.category_id::text live_category_id,p.brand_id::text live_brand_id,p.ip_license_id::text live_ip_license_id,p.resource_type live_resource_type,p.currency live_currency,p.description live_description,p.cover_url live_cover_url,p.gallery live_gallery,p.base_price live_base_price,p.customizable live_customizable,p.customization_schema live_customization_schema,p.catalog_attributes live_catalog_attributes,p.metadata live_metadata,case when (p.status='active' and r.status='pending') then 'pending_review' else p.status end status,(p.status='active' and r.status='pending') change_request,p.submitted_at,p.reviewed_at,p.review_reason,p.current_review_version_id,p.updated_at,r.id commerce_version_id,r.product_id commerce_product_id,r.store_id commerce_store_id,r.status commerce_status,
r.snapshot #>> '{product,id}' commerce_snapshot_product_id,r.snapshot #>> '{product,store_id}' commerce_snapshot_store_id,
jsonb_typeof(r.snapshot #> '{product,customization_schema}') commerce_schema_type,
coalesce((r.snapshot #> '{product,customization_schema}') ? 'commerce_rules',false) commerce_rules_present,
r.snapshot #> '{product,customization_schema,commerce_rules}' commerce_rules,
br.payload->>'name' brand_name,br.status brand_status,br.payload->>'owner_entity_name' brand_owner_entity_name,
lic.payload->>'ip_name' ip_license_name,lic.status ip_license_status,lic.payload->>'licensor_name' ip_licensor_name,lic.payload->>'license_reference' ip_license_reference,lic.payload->>'expires_at' ip_license_expires_at,
case when t.id is not null then jsonb_build_object('id',t.id,'status',t.status,'title',t.title,'fixed_attributes',coalesce(t.fixed_attributes,'[]'::jsonb),'editable_attributes',coalesce(t.editable_attributes,'[]'::jsonb),'manufacturing_rules',coalesce(t.manufacturing_rules,'{}'::jsonb),'design_zones',coalesce(t.manufacturing_rules->'design_zones','[]'::jsonb)) else null end product_template,
case when mp.id is not null then jsonb_build_object('status',mp.status,'process',coalesce(mp.process,'[]'::jsonb),'materials',coalesce(mp.materials,'[]'::jsonb)) else null end manufacturing_profile,
coalesce(r.snapshot -> 'variants','[]'::jsonb) proposed_variants,
coalesce((select jsonb_agg(jsonb_build_object('id',lv.id,'name',lv.name,'sku',lv.sku,'price',lv.price,'stock',lv.stock,'image_url',lv.image_url,'attributes',coalesce(lv.attributes,'{}'::jsonb),'manufacturing_spec',coalesce(lv.manufacturing_spec,'{}'::jsonb)) order by lv.created_at,lv.id) from product_variants lv where lv.product_id=p.id),'[]'::jsonb) live_variants,
to_char(p.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_updated_at`;
const PRODUCT_VARIANT_PAGE_PROJECTION=`v.id,v.product_id,v.name,v.sku,v.barcode,v.image_url,v.attributes,v.price,v.price_version,v.price_updated_at,v.stock,v.low_stock_threshold,v.weight_grams,v.manufacturing_spec,v.created_at,v.updated_at,to_char(v.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_updated_at`;

function variant(row:Row): ProductVariant { return { id:String(row.id),product_id:String(row.product_id),name:String(row.name),sku:row.sku?String(row.sku):null,barcode:row.barcode?String(row.barcode):null,image_url:row.image_url?String(row.image_url):null,attributes:Object.fromEntries(Object.entries(object(row.attributes)).map(([key,value])=>[key,String(value)])),price:number(row.price),price_version:String(row.price_version),price_updated_at:iso(row.price_updated_at),stock:number(row.stock),low_stock_threshold:number(row.low_stock_threshold),weight_grams:row.weight_grams===null?null:number(row.weight_grams),manufacturing_spec:object(row.manufacturing_spec),created_at:iso(row.created_at),updated_at:row.version_updated_at||row.cursor_updated_at?String(row.version_updated_at??row.cursor_updated_at):iso(row.updated_at),...(row.review_status==="pending_review"?{review_status:"pending_review" as const}:{}),...(row.review_version_id?{review_version_id:String(row.review_version_id)}:{}) }; }
function reviewVersion(row:Row): ProductReviewVersion { return { id:String(row.id),product_id:String(row.product_id),store_id:String(row.store_id),version:number(row.version),base_version_id:row.base_version_id?String(row.base_version_id):null,status:row.status as ProductReviewVersion["status"],snapshot:object(row.snapshot),submitted_by:row.submitted_by?String(row.submitted_by):null,submitted_at:iso(row.submitted_at),reviewed_by:row.reviewed_by?String(row.reviewed_by):null,reviewed_at:optionalIso(row.reviewed_at),review_reason:row.review_reason?String(row.review_reason):null }; }
export function product(row:Row): MerchantProduct {
  const variants=Array.isArray(row.product_variants) ? row.product_variants.map(item=>variant(item as Row)) : undefined;
  const review=row.review_version && typeof row.review_version==="object" ? reviewVersion(row.review_version as Row) : null;
  const latestReviewStatus=row.latest_review_status==="approved"||row.latest_review_status==="rejected"
    ? row.latest_review_status
    : review && (review.status==="approved"||review.status==="rejected")
      ? review.status
      : undefined;
  return { id:String(row.id),store_id:String(row.store_id),sku:row.sku?String(row.sku):null,name:String(row.name),category:String(row.category),category_id:row.category_id?String(row.category_id):null,brand_id:row.brand_id?String(row.brand_id):null,ip_license_id:row.ip_license_id?String(row.ip_license_id):null,catalog_attributes:object(row.catalog_attributes) as MerchantProduct["catalog_attributes"],resource_type:row.resource_type as MerchantProduct["resource_type"],description:row.description?String(row.description):null,cover_url:row.cover_url?String(row.cover_url):null,gallery:list(row.gallery),base_price:number(row.base_price),currency:String(row.currency),delivery_min_days:number(row.delivery_min_days),delivery_max_days:number(row.delivery_max_days),after_sales_summary:String(row.after_sales_summary),shipping_method:String(row.shipping_method),shipping_fee:number(row.shipping_fee),price_version:String(row.price_version),price_updated_at:iso(row.price_updated_at),customizable:Boolean(row.customizable),customization_schema:object(row.customization_schema),status:row.status as MerchantProduct["status"],metadata:object(row.metadata),submitted_at:optionalIso(row.submitted_at),reviewed_at:optionalIso(row.reviewed_at),reviewed_by:row.reviewed_by?String(row.reviewed_by):null,review_reason:row.review_reason?String(row.review_reason):null,current_review_version_id:row.current_review_version_id?String(row.current_review_version_id):null,approved_review_version_id:row.approved_review_version_id?String(row.approved_review_version_id):null,...(latestReviewStatus?{latest_review_status:latestReviewStatus}:{}),created_at:iso(row.created_at),updated_at:iso(row.updated_at),...(variants ? { product_variants:variants } : {}),...(row.stores ? { stores:object(row.stores) } : {}),...(review ? { review_version:review } : {}),...(row.variant_count==null?{}:{variant_count:Number(row.variant_count),...(row.active_variant_count==null?{}:{active_variant_count:Number(row.active_variant_count)}),stock_total:Number(row.stock_total??0)}) };
}

async function ensureActor(tx:QueryExecutor,principal:IdentityPrincipal):Promise<void> {
  await lockIdentityProfile(tx,principal);
  await tx.query(`insert into profiles(id,identity_issuer,identity_subject,email,display_name,avatar_url) values($1::uuid,$2,$3,$4,$5,$6)
    on conflict(id) do update set identity_issuer=excluded.identity_issuer,identity_subject=excluded.identity_subject,email=excluded.email,updated_at=now()`,[principal.accountId,principal.issuer,principal.subject,principal.email,principal.displayName,principal.avatarUrl]);
  await synchronizeIdentityRole(tx,principal.accountId,principal.role);
  await ensureAiCreditAccount(tx,principal.accountId);
}
function mutationConflict():Error { return productGovernanceError("该操作标识已用于其他内容，请刷新后重试",409,"PRODUCT_MUTATION_IDEMPOTENCY_CONFLICT"); }
async function mutationReplay(tx:QueryExecutor,input:{ actorId:string;storeId:string;action:string;key:string;fingerprint:string }):Promise<MerchantProduct|null> {
  const row=first(await tx.query<Row>("select * from product_mutation_idempotency where actor_id=$1::uuid and action=$2 and idempotency_key=$3::uuid",[input.actorId,input.action,input.key]));
  if (!row) return null;if (String(row.store_id)!==input.storeId || String(row.request_fingerprint)!==input.fingerprint) throw mutationConflict();return product(object(row.response_payload));
}
async function rememberMutation(tx:QueryExecutor,input:{ actorId:string;storeId:string;action:string;key:string;fingerprint:string;productId:string|null;response:unknown }):Promise<void> {
  await tx.query(`insert into product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload) values($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::uuid,$7::jsonb)`,[input.actorId,input.storeId,input.action,input.key,input.fingerprint,input.productId,JSON.stringify(input.response)]);
}
async function loadVariants(tx:QueryExecutor,productId:string):Promise<ProductVariant[]> { return (await tx.query<Row>("select * from product_variants where product_id=$1::uuid order by created_at,id",[productId])).rows.map(variant); }
async function loadTemplate(tx:QueryExecutor,storeId:string,productId:string):Promise<unknown> { return first(await tx.query<Row>("select * from product_templates where store_id=$1::uuid and product_id=$2::uuid",[storeId,productId])); }
async function createReviewVersion(tx:QueryExecutor,current:MerchantProduct,actorId:string,baseId:string|null,variantsOverride?:readonly ProductVariant[]):Promise<ProductReviewVersion> {
  const latest=first(await tx.query<{ version:number }>("select version from product_review_versions where product_id=$1::uuid order by version desc limit 1",[current.id]));
  const snapshot=buildProductReviewSnapshot(current,variantsOverride ?? await loadVariants(tx,current.id),await loadTemplate(tx,current.store_id,current.id));
  const row=first(await tx.query<Row>(`insert into product_review_versions(product_id,store_id,version,base_version_id,status,snapshot,submitted_by,submitted_at)
    values($1::uuid,$2::uuid,$3,$4::uuid,'pending',$5::jsonb,$6::uuid,coalesce($7::timestamptz,now())) returning *`,[current.id,current.store_id,number(latest?.version)+1,baseId,JSON.stringify(snapshot),actorId,current.submitted_at]));
  if (!row) throw productGovernanceError("审核版本创建失败",500,"PRODUCT_REVIEW_VERSION_FAILED");return reviewVersion(row);
}
async function appendMovement(tx:QueryExecutor,input:{ storeId:string;product:MerchantProduct;variant:ProductVariant;previous:number|null;next:number|null;source:string;reason:string;actorId:string }):Promise<void> {
  if (input.previous===input.next) return;const event=input.previous===null?"initial":input.next===null?"deleted":input.next>=input.previous?"increase":"decrease";
  await tx.query(`insert into inventory_movements(store_id,product_id,variant_id,event_type,previous_stock,new_stock,delta,source,reason,created_by,metadata)
    values($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::uuid,$11::jsonb)`,[input.storeId,input.product.id,input.variant.id,event,input.previous,input.next,number(input.next)-number(input.previous),input.source,input.reason,input.actorId,JSON.stringify({ sku:input.variant.sku,variant_name:input.variant.name,product_name:input.product.name })]);
}
function mutationSqlValues(payload:Readonly<Record<string,unknown>>):unknown[] { return [payload.sku,payload.name,payload.category,payload.category_id,payload.brand_id,payload.ip_license_id,JSON.stringify(payload.catalog_attributes),payload.resource_type,payload.description,payload.cover_url,JSON.stringify(payload.gallery),payload.base_price,payload.currency,payload.delivery_min_days,payload.delivery_max_days,payload.after_sales_summary,payload.shipping_method,payload.shipping_fee,payload.customizable,JSON.stringify(payload.customization_schema),payload.status,JSON.stringify(payload.metadata)]; }
export function constraintError(error:unknown):never {
  if(error&&typeof error==="object"){
    const details=error as {code?:string;message?:string};
    if(details.code==="23505")throw productGovernanceError("SKU、条码或规格属性组合已存在",409,"PRODUCT_UNIQUE_CONFLICT");
    if(details.message?.includes("PRODUCT_VARIANT_LIMIT_EXCEEDED"))throw productGovernanceError("单个商品最多保留 500 个规格，请先删除不再使用的规格",409,"PRODUCT_VARIANT_LIMIT_EXCEEDED");
    const authorityErrors:Record<string,{message:string;code:string}>={
      PRODUCT_BRAND_NOT_ACTIVE:{message:"所选品牌不存在或当前不可用",code:"PRODUCT_BRAND_NOT_ACTIVE"},
      PRODUCT_BRAND_NOT_OWNED:{message:"所选品牌不属于当前店铺，且没有对应授权",code:"PRODUCT_BRAND_NOT_OWNED"},
      PRODUCT_IP_LICENSE_NOT_ACTIVE:{message:"所选 IP 授权不存在或当前不可用",code:"PRODUCT_IP_LICENSE_NOT_ACTIVE"},
      PRODUCT_IP_LICENSE_STORE_MISMATCH:{message:"所选 IP 授权不属于当前店铺",code:"PRODUCT_IP_LICENSE_STORE_MISMATCH"},
      PRODUCT_IP_LICENSE_TIME_INVALID:{message:"所选 IP 授权尚未生效或已经过期",code:"PRODUCT_IP_LICENSE_TIME_INVALID"},
      PRODUCT_IP_LICENSE_BRAND_MISMATCH:{message:"商品品牌与所选 IP 授权不一致",code:"PRODUCT_IP_LICENSE_BRAND_MISMATCH"},
      PRODUCT_IP_LICENSE_CHANNEL_FORBIDDEN:{message:"所选 IP 授权不允许在当前销售渠道使用",code:"PRODUCT_IP_LICENSE_CHANNEL_FORBIDDEN"},
      PRODUCT_IP_LICENSE_CATEGORY_FORBIDDEN:{message:"所选 IP 授权不覆盖当前商品分类",code:"PRODUCT_IP_LICENSE_CATEGORY_FORBIDDEN"},
      PRODUCT_CATEGORY_REQUIRED:{message:"提交审核前必须选择有效的平台商品分类",code:"PRODUCT_CATEGORY_REQUIRED"},
      PRODUCT_CATEGORY_NOT_ACTIVE:{message:"所选平台商品分类已停用或不允许发布商品",code:"PRODUCT_CATEGORY_NOT_ACTIVE"},
    };
    const authority=Object.entries(authorityErrors).find(([marker])=>details.message?.includes(marker))?.[1];
    if(authority)throw productGovernanceError(authority.message,409,authority.code);
  }
  throw error;
}
function mapReviewVariants(raw: unknown): NonNullable<ProductReviewQueueItem["variants"]> {
  if (!Array.isArray(raw)) return [];
  return raw.map(entry => {
    const item = object(entry);
    const attrs = object(item.attributes);
    const spec = object(item.manufacturing_spec);
    return {
      ...(typeof item.id === "string" && item.id ? { id: item.id } : {}),
      name: String(item.name ?? ""),
      sku: item.sku ? String(item.sku) : null,
      price: number(item.price),
      ...(item.stock !== undefined && item.stock !== null ? { stock: number(item.stock) } : {}),
      ...(item.image_url !== undefined ? { image_url: item.image_url ? String(item.image_url) : null } : {}),
      ...(Object.keys(attrs).length > 0 ? { attributes: Object.fromEntries(Object.entries(attrs).map(([k, v]) => [k, String(v)])) } : {}),
      ...(spec.sale_paused === true || spec.sale_paused === "true" || item.sale_paused === true ? { sale_paused: true } : {}),
    };
  });
}
interface ReviewTemplateSummary {
  readonly id?: string;
  readonly status: string;
  readonly title?: string | null;
  readonly fixed_attributes: readonly { readonly label: string; readonly value: string }[];
  readonly editable_attributes: readonly { readonly label: string; readonly options: readonly string[] }[];
  readonly manufacturing_rules: {
    readonly allowed_processes: readonly string[];
    readonly required_materials: readonly string[];
    readonly forbidden_changes: readonly string[];
    readonly quality_checks: readonly string[];
  };
  readonly design_zones: readonly Readonly<Record<string, unknown>>[];
}

export interface ProductReviewQueueItemWithDetails extends ProductReviewQueueItem {
  readonly brand_id: string | null;
  readonly ip_license_id: string | null;
  readonly customization_schema: Readonly<Record<string, unknown>>;
  readonly catalog_attributes: Readonly<Record<string, unknown>>;
  readonly product_template: ReviewTemplateSummary | null;
  readonly brand_info?: {
    readonly id: string;
    readonly name: string | null;
    readonly status: string | null;
    readonly owner_entity_name: string | null;
  } | null;
  readonly ip_license_info?: {
    readonly id: string;
    readonly ip_name: string | null;
    readonly status: string | null;
    readonly licensor_name: string | null;
    readonly license_reference: string | null;
    readonly expires_at: string | null;
  } | null;
  readonly store_qualification?: {
    readonly status: string | null;
    readonly qualification_type: string | null;
    readonly qualification_expires_at: string | null;
  };
  readonly delivery_min_days?: number;
  readonly delivery_max_days?: number;
  readonly shipping_fee?: number;
  readonly shipping_method?: string;
}

function mapReviewTemplate(raw: unknown): ReviewTemplateSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  const rules = object(src.manufacturing_rules);
  const fixedAttributes = Array.isArray(src.fixed_attributes)
    ? src.fixed_attributes
        .map(entry => object(entry))
        .filter(entry => typeof entry.label === "string" && entry.label.trim().length > 0)
        .map(entry => ({ label: String(entry.label).trim(), value: String(entry.value ?? "").trim() }))
    : [];
  const editableAttributes = Array.isArray(src.editable_attributes)
    ? src.editable_attributes
        .map(entry => object(entry))
        .filter(entry => typeof entry.label === "string" && entry.label.trim().length > 0)
        .map(entry => ({
          label: String(entry.label).trim(),
          options: Array.isArray(entry.options) ? entry.options.map(v => String(v ?? "").trim()).filter(Boolean) : [],
        }))
    : [];
  const rawZones = Array.isArray(src.design_zones)
    ? src.design_zones
    : Array.isArray(rules.design_zones)
      ? rules.design_zones
      : [];
  const designZones = rawZones
    .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object" && !Array.isArray(entry)))
    .map(entry => ({ ...entry }));
  return {
    ...(typeof src.id === "string" && src.id ? { id: src.id } : {}),
    status: typeof src.status === "string" && src.status ? src.status : "draft",
    ...(src.title !== undefined ? { title: src.title ? String(src.title) : null } : {}),
    fixed_attributes: fixedAttributes,
    editable_attributes: editableAttributes,
    manufacturing_rules: {
      allowed_processes: list(rules.allowed_processes),
      required_materials: list(rules.required_materials),
      forbidden_changes: list(rules.forbidden_changes),
      quality_checks: list(rules.quality_checks),
    },
    design_zones: designZones,
  };
}

function mapReviewManufacturingProfile(raw: unknown): ProductReviewManufacturingProfileSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const src = raw as Record<string, unknown>;
  return {
    status: src.status === "active" ? "active" : "draft",
    process: list(src.process),
    materials: list(src.materials),
  };
}

function computeReviewManufacturingBinding(
  info: { id: string; store_id: string; name: string; category: string; category_id: string | null; status: string; customizable: boolean },
  profileSummary: ProductReviewManufacturingProfileSummary | null,
  templateSummary: ReviewTemplateSummary | null,
): ProductReviewManufacturingBindingSummary {
  const managed: ManagedProduct = {
    id: info.id,
    store_id: info.store_id,
    name: info.name,
    category: info.category,
    category_id: info.category_id,
    status: info.status === "pending_review" ? "active" : info.status,
    customizable: info.customizable,
    variants: [],
  };
  const profileObj: ManufacturingProfile | null = profileSummary
    ? {
        id: "",
        store_id: info.store_id,
        equipment: [],
        materials: profileSummary.materials,
        process: profileSummary.process,
        limitations: [],
        quality_checks: [],
        status: profileSummary.status,
        version: 1,
        created_at: "",
        updated_at: "",
      }
    : null;
  const templateObj: ProductTemplate | null = templateSummary
    ? {
        id: templateSummary.id || "",
        store_id: info.store_id,
        product_id: info.id,
        template_key: `merchant-product:${info.id}`,
        title: templateSummary.title || "",
        category: info.category,
        base_model: info.name,
        fixed_attributes: templateSummary.fixed_attributes.map((item, idx) => ({ key: `fixed_${idx}`, ...item })),
        editable_attributes: templateSummary.editable_attributes.map((item, idx) => ({ key: `editable_${idx}`, ...item })),
        manufacturing_rules: {
          allowed_processes: templateSummary.manufacturing_rules.allowed_processes,
          required_materials: templateSummary.manufacturing_rules.required_materials,
          forbidden_changes: templateSummary.manufacturing_rules.forbidden_changes,
          quality_checks: templateSummary.manufacturing_rules.quality_checks,
          design_zones: templateSummary.design_zones,
        },
        status: templateSummary.status === "active" ? "active" : templateSummary.status === "archived" ? "archived" : "draft",
        version: 1,
        created_at: "",
        updated_at: "",
      }
    : null;
  return evaluateManufacturingBinding(managed, profileObj, templateObj);
}

export function reviewQueueItem(row:Row):ProductReviewQueueItemWithDetails{
  const isChange = row.change_request===true;
  const proposed = { sku:row.sku?String(row.sku):null, name:String(row.name), category:String(row.category), description:row.description?String(row.description):null, cover_url:row.cover_url?String(row.cover_url):null, base_price:number(row.base_price), customizable:Boolean(row.customizable) };
  const gallery = list(row.gallery);
  const proposedVariants = mapReviewVariants(row.proposed_variants);
  const liveVariants = mapReviewVariants(row.live_variants);
  const variants = isChange && proposedVariants.length > 0 ? proposedVariants : (liveVariants.length > 0 ? liveVariants : proposedVariants);
  const liveCoverUrl = row.live_cover_url ? String(row.live_cover_url) : null;
  const brandId = row.brand_id ? String(row.brand_id) : null;
  const ipLicenseId = row.ip_license_id ? String(row.ip_license_id) : null;
  const customizationSchema = object(row.customization_schema);
  const catalogAttributes = object(row.catalog_attributes);
  const productTemplate = mapReviewTemplate(row.product_template);
  const hasManufacturingProfile = Object.hasOwn(row, "manufacturing_profile");
  const manufacturingProfile = mapReviewManufacturingProfile(row.manufacturing_profile);
  const manufacturingBinding = hasManufacturingProfile && proposed.customizable
    ? computeReviewManufacturingBinding(
        {
          id: String(row.id),
          store_id: String(row.store_id),
          name: proposed.name,
          category: proposed.category,
          category_id: row.category_id ? String(row.category_id) : null,
          status: String(row.status),
          customizable: proposed.customizable,
        },
        manufacturingProfile,
        productTemplate,
      )
    : undefined;
  const hasStoreQual = row.store_status !== undefined || row.store_qualification_type !== undefined || row.store_qualification_expires_at !== undefined;
  const changeDiff = isChange ? buildProductReviewChangeDiff(
    {
      sku:row.live_sku?String(row.live_sku):null,
      name:String(row.live_name ?? row.name),
      category:String(row.live_category ?? row.category),
      category_id:row.live_category_id?String(row.live_category_id):null,
      brand_id:row.live_brand_id?String(row.live_brand_id):null,
      ip_license_id:row.live_ip_license_id?String(row.live_ip_license_id):null,
      resource_type:row.live_resource_type?String(row.live_resource_type):null,
      currency:row.live_currency?String(row.live_currency):null,
      description:row.live_description?String(row.live_description):null,
      cover_url:liveCoverUrl,
      gallery:list(row.live_gallery),
      base_price:number(row.live_base_price ?? row.base_price),
      customizable:Boolean(row.live_customizable ?? row.customizable),
      customization_schema:object(row.live_customization_schema),
      catalog_attributes:object(row.live_catalog_attributes),
      metadata:object(row.live_metadata),
      ...(Array.isArray(row.live_variants) ? { variants: row.live_variants as { id?: string; name?: string; sku?: string | null; price?: number }[] } : {}),
    },
    {
      ...proposed,
      category_id:row.category_id?String(row.category_id):null,
      brand_id:brandId,
      ip_license_id:ipLicenseId,
      resource_type:row.resource_type?String(row.resource_type):null,
      currency:row.currency?String(row.currency):null,
      gallery,
      customization_schema:customizationSchema,
      catalog_attributes:catalogAttributes,
      metadata:object(row.metadata),
      ...(Array.isArray(row.proposed_variants) ? { variants: row.proposed_variants as { id?: string; name?: string; sku?: string | null; price?: number }[] } : {}),
    },
  ) : undefined;
  return {
    commerce_review:buildProductReviewCommerce({id:String(row.id),store_id:String(row.store_id),status:String(row.status),current_review_version_id:row.current_review_version_id?String(row.current_review_version_id):null},
      {id:row.commerce_version_id,product_id:row.commerce_product_id,store_id:row.commerce_store_id,status:row.commerce_status,snapshot_product_id:row.commerce_snapshot_product_id,snapshot_store_id:row.commerce_snapshot_store_id,schema_type:row.commerce_schema_type,rules_present:row.commerce_rules_present,rules:row.commerce_rules}),
    id:String(row.id),store_id:String(row.store_id),store_name:String(row.store_name),...proposed,
    brand_id:brandId,
    ip_license_id:ipLicenseId,
    customization_schema:customizationSchema,
    catalog_attributes:catalogAttributes,
    product_template:productTemplate,
    ...(hasManufacturingProfile ? { manufacturing_profile: manufacturingProfile } : {}),
    ...(manufacturingBinding ? { manufacturing_binding: manufacturingBinding } : {}),
    ...(brandId ? { brand_info: { id: brandId, name: row.brand_name ? String(row.brand_name) : null, status: row.brand_status ? String(row.brand_status) : null, owner_entity_name: row.brand_owner_entity_name ? String(row.brand_owner_entity_name) : null } } : {}),
    ...(ipLicenseId ? { ip_license_info: { id: ipLicenseId, ip_name: row.ip_license_name ? String(row.ip_license_name) : null, status: row.ip_license_status ? String(row.ip_license_status) : null, licensor_name: row.ip_licensor_name ? String(row.ip_licensor_name) : null, license_reference: row.ip_license_reference ? String(row.ip_license_reference) : null, expires_at: row.ip_license_expires_at ? String(row.ip_license_expires_at) : null } } : {}),
    ...(hasStoreQual ? { store_qualification: { status: row.store_status ? String(row.store_status) : null, qualification_type: row.store_qualification_type ? String(row.store_qualification_type) : null, qualification_expires_at: optionalIso(row.store_qualification_expires_at) } } : {}),
    ...(row.delivery_min_days != null ? { delivery_min_days: number(row.delivery_min_days) } : {}),
    ...(row.delivery_max_days != null ? { delivery_max_days: number(row.delivery_max_days) } : {}),
    ...(row.shipping_fee != null ? { shipping_fee: number(row.shipping_fee) } : {}),
    ...(row.shipping_method ? { shipping_method: String(row.shipping_method) } : {}),
    ...(gallery.length > 0 ? { gallery } : {}),
    ...(isChange ? { live_cover_url: liveCoverUrl } : {}),
    ...(variants.length > 0 ? { variants } : {}),
    change_request:isChange,...(changeDiff && changeDiff.length > 0 ? { change_diff: changeDiff } : {}),
    status:row.status as ProductReviewQueueItem["status"],submitted_at:optionalIso(row.submitted_at),reviewed_at:optionalIso(row.reviewed_at),review_reason:row.review_reason?String(row.review_reason):null,current_review_version_id:row.current_review_version_id?String(row.current_review_version_id):null,updated_at:iso(row.updated_at),
  };
}
async function assertProduct(tx:QueryExecutor,storeId:string,productId:string,lock=false):Promise<MerchantProduct> { const row=first(await tx.query<Row>(`select * from products where id=$1::uuid and store_id=$2::uuid${lock?" for update":""}`,[productId,storeId]));if (!row) throw productGovernanceError("商品不存在或不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND");return product(row); }

export function createPostgresProductGovernanceRepository(database:Database, independentAccounts = false):ProductGovernanceRepository {
  return {
    ensurePrincipal(principal){return database.run(tx=>ensureActor(tx,principal));},
    async isProductPhotoInUse(storeId,photoPath){
      if(process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"){
        const row=first(await database.query<Row>("select ido_consumer_identity.is_product_photo_in_use($1::uuid,$2::text) as used",[storeId,photoPath]));
        return row?.used===true;
      }
      const row=first(await database.query<Row>(`select exists(select 1 from products p where p.store_id=$1::uuid and (right(coalesce(p.cover_url,''),length($2))=$2
          or exists(select 1 from jsonb_array_elements_text(case when jsonb_typeof(p.gallery)='array' then p.gallery else '[]'::jsonb end) url where right(url,length($2))=$2)))
        or exists(select 1 from product_variants v join products vp on vp.id=v.product_id where vp.store_id=$1::uuid and right(coalesce(v.image_url,''),length($2))=$2)
        or exists(select 1 from product_templates t,jsonb_array_elements(case when jsonb_typeof(t.manufacturing_rules->'design_zones')='array' then t.manufacturing_rules->'design_zones' else '[]'::jsonb end) zone
          where t.store_id=$1::uuid and right(coalesce(zone#>>'{photo,url}',''),length($2))=$2)
        or exists(select 1 from stores s where s.id=$1::uuid and right(coalesce(s.logo_url,''),length($2))=$2) as used`,[storeId,photoPath]));
      return row?.used===true;
    },
    async findActiveStore(accountId){const row=first(await database.query<Row>(`select id,owner_id,name from stores where ${storeAccountPredicate(independentAccounts,"stores.id","stores.owner_id","$1::uuid")} and status='active' limit 1`,[accountId]));return row?{id:String(row.id),owner_id:String(row.owner_id),name:String(row.name)}:null;},
    async findActiveProductCategory(categoryId){const row=first(await database.query<Row>("select id,name from product_categories where id=$1::uuid and status='active' and allows_products=true",[categoryId]));return row?{id:String(row.id),name:String(row.name)}:null;},
    async findMerchantProduct(storeId,productId){const reviewStatusCol=independentAccounts?"p.latest_review_status":LATEST_REVIEW_STATUS_SUBQUERY;const row=first(await database.query<Row>(`select p.*,${reviewStatusCol} from products p where p.id=$1::uuid and p.store_id=$2::uuid`,[productId,storeId]));return row?product(row):null;},
    async listMerchantProducts(actorId,storeId,query){const params:unknown[]=[storeId],where=["p.store_id=$1::uuid"];if(query.status!=="all"){params.push(query.status);where.push(`p.status=$${params.length}`);}if(query.query){params.push(query.query);where.push(`(strpos(lower(p.name),$${params.length})>0 or strpos(lower(coalesce(p.sku,'')),$${params.length})>0)`);}if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(p.updated_at,p.id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);const reviewStatusCol=independentAccounts?"p.latest_review_status":LATEST_REVIEW_STATUS_SUBQUERY;const rows=(await database.query<Row>(`select ${MERCHANT_PRODUCT_LIST_BASE_PROJECTION},${reviewStatusCol} from products p where ${where.join(" and ")} order by p.updated_at desc,p.id desc limit $${params.length}`,params)).rows,pageRows=rows.slice(0,query.limit),last=pageRows.at(-1);const countRow=(await database.query<Row>("select count(*)::integer all_count,count(*) filter(where status='draft')::integer draft,count(*) filter(where status='pending_review')::integer pending_review,count(*) filter(where status='active')::integer active,count(*) filter(where status='rejected')::integer rejected,count(*) filter(where status='archived')::integer archived,count(*) filter(where status='suspended')::integer suspended from products where store_id=$1::uuid",[storeId])).rows[0]??{};const counts={all:Number(countRow.all_count??0),draft:Number(countRow.draft??0),pending_review:Number(countRow.pending_review??0),active:Number(countRow.active??0),rejected:Number(countRow.rejected??0),archived:Number(countRow.archived??0),suspended:Number(countRow.suspended??0)};return{items:pageRows.map(product),nextCursor:rows.length>query.limit&&last?encodeMerchantProductCursor(last.cursor_updated_at,last.id,actorId,storeId,query.status):null,counts};},
    createProduct(storeId,actorId,input){return database.run(async tx=>{
      const fingerprint=productMutationFingerprint("create",storeId,null,input.payload);const replay=await mutationReplay(tx,{actorId,storeId,action:"create",key:input.idempotency_key,fingerprint});if(replay)return{product:replay,replayed:true};
      let row:Row|null;try{row=first(await tx.query<Row>(`insert into products(id,store_id,sku,name,category,category_id,brand_id,ip_license_id,catalog_attributes,resource_type,description,cover_url,gallery,base_price,currency,delivery_min_days,delivery_max_days,after_sales_summary,shipping_method,shipping_fee,customizable,customization_schema,status,metadata,submitted_at)
        values(gen_random_uuid(),$1::uuid,$2,$3,$4,$5::uuid,$6::uuid,$7::uuid,$8::jsonb,$9,$10,$11,$12::jsonb,$13,$14,$15,$16,$17,$18,$19,$20,$21::jsonb,$22,$23::jsonb,case when $22='pending_review' then now() else null end) returning *`,[storeId,...mutationSqlValues(input.payload)]));}catch(error){constraintError(error);}
      if(!row)throw productGovernanceError("商品创建失败",500);let created=product(row);
      if(created.status==="pending_review"){const version=await createReviewVersion(tx,created,actorId,null);row=first(await tx.query<Row>("update products set current_review_version_id=$2::uuid where id=$1::uuid returning *",[created.id,version.id]));created=product(row ?? row!);}
      await rememberMutation(tx,{actorId,storeId,action:"create",key:input.idempotency_key,fingerprint,productId:created.id,response:created});return{product:created,replayed:false};
    });},
    updateProduct(storeId,actorId,productId,input){return database.run(async tx=>{
      const fingerprint=productMutationFingerprint("update",storeId,productId,input.payload);const replay=await mutationReplay(tx,{actorId,storeId,action:"update",key:input.idempotency_key,fingerprint});if(replay)return{product:replay,replayed:true};
      const current=await assertProduct(tx,storeId,productId,true);if(current.status==="suspended")throw productGovernanceError("商品已被平台强制下架",409,"PRODUCT_SUSPENDED");
      if(!input.expected_updated_at || iso(input.expected_updated_at)!==current.updated_at)throw productGovernanceError("商品内容或状态已变化，请刷新后重试",409,"PRODUCT_MUTATION_STATE_CONFLICT");
      const next=input.payload as Readonly<Record<string,unknown>>;const nextStatus=String(next.status);
      const approvedBasePriceRow=current.approved_review_version_id
        ? first(await tx.query<{ base_price: string | null }>("select (snapshot#>>'{product,base_price}') as base_price from product_review_versions where id=$1::uuid and product_id=$2::uuid", [current.approved_review_version_id, productId]))
        : null;
      const approvedBasePrice=approvedBasePriceRow?.base_price!=null?Number(approvedBasePriceRow.base_price):null;
      const tierDecision=classifyProductEditReviewTier(current,next,approvedBasePrice);
      const contentChanged=tierDecision.changedFields.length>0;
      const reviewRequired=tierDecision.tier==="review_required";
      if(current.status==="pending_review" && contentChanged && nextStatus==="pending_review")throw productGovernanceError("待审核商品不能直接修改，请先撤回为草稿",409,"PRODUCT_REVIEW_LOCKED");
      const pendingChange=current.status==="active"&&Boolean(current.current_review_version_id)&&current.current_review_version_id!==current.approved_review_version_id;
      if(pendingChange && nextStatus==="pending_review" && !contentChanged){
        await rememberMutation(tx,{actorId,storeId,action:"update",key:input.idempotency_key,fingerprint,productId,response:current});
        return{product:current,replayed:false};
      }
      let priorStagedVariants: ProductVariant[] = [];
      if(pendingChange && current.current_review_version_id){
        const priorPendingRow=first(await tx.query<Row>("select snapshot from product_review_versions where id=$1::uuid and product_id=$2::uuid and status='pending'",[current.current_review_version_id,productId]));
        if(priorPendingRow){
          const snap=object(priorPendingRow.snapshot);
          if(Array.isArray(snap.variants)){
            priorStagedVariants=snap.variants.map(item=>variant(object(item)));
          }
        }
        await tx.query("update product_review_versions set status='withdrawn' where id=$1::uuid and status='pending'",[current.current_review_version_id]);
      }
      if(current.status==="active" && !pendingChange && !reviewRequired && nextStatus==="active"){
        // Rule 2: Exempt operational/shipping edits & ±20% price adjustments apply immediately without review or resetting AI templates.
        const row=first(await tx.query<Row>(
          `update products set base_price=$3,delivery_min_days=$4,delivery_max_days=$5,after_sales_summary=$6,shipping_method=$7,shipping_fee=$8,
           price_version=case when base_price<>$3 then gen_random_uuid() else price_version end,
           price_updated_at=case when base_price<>$3 then now() else price_updated_at end,
           updated_at=now()
           where id=$1::uuid and store_id=$2::uuid returning *`,
          [productId,storeId,next.base_price,next.delivery_min_days,next.delivery_max_days,next.after_sales_summary,next.shipping_method,next.shipping_fee],
        ));
        if(!row)throw productGovernanceError("商品更新失败",500);
        const updated=product(row);
        await rememberMutation(tx,{actorId,storeId,action:"update",key:input.idempotency_key,fingerprint,productId,response:updated});
        return{product:updated,replayed:false};
      }
      if(current.status==="active" && contentChanged && nextStatus==="pending_review"){
        const liveVariants=await loadVariants(tx,current.id);
        const liveVariantIds=new Set(liveVariants.map(item=>item.id));
        const mergedVariants=[...liveVariants,...priorStagedVariants.filter(item=>!liveVariantIds.has(item.id))];
        let baseId=current.approved_review_version_id;
        if(!baseId){const baselineSnapshot=buildProductReviewSnapshot(current,liveVariants,await loadTemplate(tx,storeId,current.id));const baseline=first(await tx.query<Row>(`insert into product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,reviewed_by,reviewed_at) values($1::uuid,$2::uuid,coalesce((select max(version) from product_review_versions where product_id=$1::uuid),0)+1,'approved',$3::jsonb,$4::uuid,$5::timestamptz,$6::uuid,$7::timestamptz) returning *`,[current.id,storeId,JSON.stringify(baselineSnapshot),actorId,current.created_at,current.reviewed_by,current.reviewed_at]));baseId=baseline?String(baseline.id):null;}
        const proposal={...current,...Object.fromEntries(STAGED_FIELDS.map(key=>[key,next[key]])),status:"pending_review",submitted_at:nowIso()} as MerchantProduct;
        const version=await createReviewVersion(tx,proposal,actorId,baseId,mergedVariants);
        const staged=first(await tx.query<Row>("update products set current_review_version_id=$2::uuid,approved_review_version_id=$3::uuid,review_reason=null,updated_at=now() where id=$1::uuid and store_id=$4::uuid returning *",[productId,version.id,baseId,storeId]));
        if(!staged)throw productGovernanceError("商品更新失败",500);const updated=product(staged);
        await rememberMutation(tx,{actorId,storeId,action:"update",key:input.idempotency_key,fingerprint,productId,response:updated});return{product:updated,replayed:false};
      }
      if(pendingChange && nextStatus==="active" && !contentChanged){
        // Withdraw the pending change: the approved version simply keeps selling.
        const kept=first(await tx.query<Row>("update products set current_review_version_id=approved_review_version_id,review_reason=null,updated_at=now() where id=$1::uuid and store_id=$2::uuid returning *",[productId,storeId]));
        if(!kept)throw productGovernanceError("商品更新失败",500);const updated=product(kept);
        await rememberMutation(tx,{actorId,storeId,action:"update",key:input.idempotency_key,fingerprint,productId,response:updated});return{product:updated,replayed:false};
      }
      if(current.status==="active" && reviewRequired && nextStatus==="active")throw productGovernanceError("已上架商品修改标题、主图、分类、授权或调价超过 ±20% 必须重新提交审核",409,"PRODUCT_REVIEW_REQUIRED");
      let currentReviewId=pendingChange?current.approved_review_version_id:current.current_review_version_id;let approvedReviewId=current.approved_review_version_id;const submittedAt:string|null=nextStatus==="pending_review"?nowIso():null;
      if(current.status==="pending_review" && nextStatus!=="pending_review"){await tx.query("update product_review_versions set status='withdrawn' where id=$1::uuid and status='pending'",[current.current_review_version_id]);const pending=first(await tx.query<Row>("select base_version_id from product_review_versions where id=$1::uuid",[current.current_review_version_id]));currentReviewId=pending?.base_version_id?String(pending.base_version_id):null;}
      let row:Row|null;try{row=first(await tx.query<Row>(`update products set sku=$3,name=$4,category=$5,category_id=$6::uuid,brand_id=$7::uuid,ip_license_id=$8::uuid,catalog_attributes=$9::jsonb,resource_type=$10,description=$11,cover_url=$12,gallery=$13::jsonb,base_price=$14,currency=$15,delivery_min_days=$16,delivery_max_days=$17,after_sales_summary=$18,shipping_method=$19,shipping_fee=$20,customizable=$21,customization_schema=$22::jsonb,status=$23,metadata=$24::jsonb,submitted_at=$25::timestamptz,reviewed_at=null,reviewed_by=null,review_reason=null,current_review_version_id=$26::uuid,approved_review_version_id=$27::uuid,price_version=case when base_price<>$14 then gen_random_uuid() else price_version end,price_updated_at=case when base_price<>$14 then now() else price_updated_at end,updated_at=now()
        where id=$1::uuid and store_id=$2::uuid returning *`,[productId,storeId,...mutationSqlValues(next),submittedAt,currentReviewId,approvedReviewId]));}catch(error){constraintError(error);}
      if(!row)throw productGovernanceError("商品更新失败",500);let updated=product(row);
      if(nextStatus==="pending_review" && current.status!=="pending_review"){let baseId=current.current_review_version_id;if(current.status==="active" && !baseId){const baselineSnapshot=buildProductReviewSnapshot(current,await loadVariants(tx,current.id),await loadTemplate(tx,storeId,current.id));const baseline=first(await tx.query<Row>(`insert into product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,reviewed_by,reviewed_at) values($1::uuid,$2::uuid,1,'approved',$3::jsonb,$4::uuid,$5::timestamptz,$6::uuid,$7::timestamptz) returning *`,[current.id,storeId,JSON.stringify(baselineSnapshot),actorId,current.created_at,current.reviewed_by,current.reviewed_at]));baseId=baseline?String(baseline.id):null;approvedReviewId=baseId;}
        const version=await createReviewVersion(tx,updated,actorId,baseId);row=first(await tx.query<Row>("update products set current_review_version_id=$2::uuid,approved_review_version_id=coalesce($3::uuid,approved_review_version_id) where id=$1::uuid returning *",[productId,version.id,approvedReviewId]));updated=product(row ?? row!);}
      if(nextStatus!=="active")await tx.query("update product_templates set status=case when $2='archived' then 'archived' else 'draft' end,version=version+1,updated_at=now() where product_id=$1::uuid and status='active'",[productId,nextStatus]);
      await rememberMutation(tx,{actorId,storeId,action:"update",key:input.idempotency_key,fingerprint,productId,response:updated});return{product:updated,replayed:false};
    });},
    async listVariants(actorId,storeId,productId,query){await assertProduct(database,storeId,productId);const params:unknown[]=[productId];const where=["v.product_id=$1::uuid"];if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(v.updated_at,v.id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);const rows=(await database.query<Row>(`select ${PRODUCT_VARIANT_PAGE_PROJECTION} from product_variants v where ${where.join(" and ")} order by v.updated_at desc,v.id desc limit $${params.length}`,params)).rows,pageRows=rows.slice(0,query.limit),last=pageRows.at(-1);return{items:pageRows.map(variant),nextCursor:rows.length>query.limit&&last?encodeProductVariantCursor(last.cursor_updated_at,last.id,actorId,storeId,productId):null};},
    createVariant(storeId,actorId,productId,input,key){return database.run(async tx=>variantMutation(tx,"variant.create",storeId,actorId,productId,null,input,null,key));},
    generateVariants(storeId,actorId,productId,input){return database.run(tx=>generateVariantMutation(tx,storeId,actorId,productId,input));},
    updateVariant(storeId,actorId,productId,variantId,input,expectedUpdatedAt,key){return database.run(async tx=>variantMutation(tx,"variant.update",storeId,actorId,productId,variantId,input,expectedUpdatedAt,key));},
    deleteVariant(storeId,actorId,productId,variantId,expectedUpdatedAt,key){return database.run(async tx=>deleteVariantMutation(tx,storeId,actorId,productId,variantId,expectedUpdatedAt,key));},
    async listInventoryAlerts(actorId,storeId,query){
      const summaryRow=first(await database.query<Row>(`select count(*)::integer total,count(*) filter(where v.stock=0)::integer out_of_stock,count(*) filter(where v.stock>0 and v.stock<=greatest(1,floor(v.low_stock_threshold/2.0)))::integer critical,count(*) filter(where v.stock>greatest(1,floor(v.low_stock_threshold/2.0)))::integer low from products p join product_variants v on v.product_id=p.id where p.store_id=$1::uuid and p.status='active' and coalesce(v.manufacturing_spec->>'sale_paused','false')<>'true' and v.stock<=v.low_stock_threshold`,[storeId]));
      const params:unknown[]=[storeId],where=["p.store_id=$1::uuid","p.status='active'","coalesce(v.manufacturing_spec->>'sale_paused','false')<>'true'","v.stock<=v.low_stock_threshold"];if(query.cursor){params.push(query.cursor.id);where.push(`v.id>$${params.length}::uuid`);}params.push(query.limit+1);
      const rows=(await database.query<Row>(`select p.id product_id,p.name product_name,p.sku product_sku,v.id variant_id,v.name variant_name,v.sku variant_sku,v.stock,v.low_stock_threshold,case when v.stock=0 then 'out_of_stock' when v.stock<=greatest(1,floor(v.low_stock_threshold/2.0)) then 'critical' else 'low' end severity from product_variants v join products p on p.id=v.product_id where ${where.join(" and ")} order by v.id limit $${params.length}`,params)).rows,pageRows=rows.slice(0,query.limit),last=pageRows.at(-1);
      return{summary:{total:number(summaryRow?.total),out_of_stock:number(summaryRow?.out_of_stock),critical:number(summaryRow?.critical),low:number(summaryRow?.low)},items:pageRows.map(row=>({product_id:String(row.product_id),product_name:String(row.product_name),product_sku:row.product_sku?String(row.product_sku):null,variant_id:String(row.variant_id),variant_name:String(row.variant_name),variant_sku:row.variant_sku?String(row.variant_sku):null,stock:number(row.stock),low_stock_threshold:number(row.low_stock_threshold),severity:row.severity as "out_of_stock"|"critical"|"low"})),nextCursor:rows.length>query.limit&&last?encodeInventoryAlertCursor(last.variant_id,actorId,storeId):null};
    },
    async listInventoryMovements(actorId,storeId,query){
      const params:unknown[]=[storeId],where=["m.store_id=$1::uuid"];if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(m.created_at,m.id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);
      const rows=(await database.query<Row>(`select m.id,m.product_id,m.variant_id,m.event_type,m.previous_stock,m.new_stock,m.delta,m.source,m.reason,coalesce(nullif(m.metadata->>'product_name',''),p.name,'已删除商品') product_name,coalesce(nullif(m.metadata->>'variant_name',''),v.name,'已删除规格') variant_name,coalesce(nullif(m.metadata->>'sku',''),v.sku) variant_sku,to_char(m.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_created_at from inventory_movements m left join products p on p.id=m.product_id left join product_variants v on v.id=m.variant_id where ${where.join(" and ")} order by m.created_at desc,m.id desc limit $${params.length}`,params)).rows,pageRows=rows.slice(0,query.limit),last=pageRows.at(-1);
      return{items:pageRows.map(row=>({id:String(row.id),product_id:String(row.product_id),variant_id:row.variant_id?String(row.variant_id):null,event_type:row.event_type as "initial"|"increase"|"decrease"|"deleted",previous_stock:row.previous_stock===null?null:number(row.previous_stock),new_stock:row.new_stock===null?null:number(row.new_stock),delta:number(row.delta),source:String(row.source),reason:row.reason?String(row.reason):null,product_name:String(row.product_name),variant_name:String(row.variant_name),variant_sku:row.variant_sku?String(row.variant_sku):null,created_at:String(row.cursor_created_at)})),nextCursor:rows.length>query.limit&&last?encodeInventoryMovementCursor(last.cursor_created_at,last.id,actorId,storeId):null};
    },
    async listReviewQueue(actorId,query){const params:unknown[]=[query.status],where=[query.status==="pending_review"?"(p.status=$1 or (p.status='active' and r.status='pending'))":"p.status=$1"];if(query.query){params.push(query.query);where.push(`(strpos(lower(p.name),$${params.length})>0 or strpos(lower(coalesce(p.sku,'')),$${params.length})>0)`);}if(query.storeId){params.push(query.storeId);where.push(`p.store_id=$${params.length}::uuid`);}if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(p.updated_at,p.id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);const single=(await database.query<{items:Row[];counts:Record<string,unknown>}>(`with page as (select ${PRODUCT_REVIEW_QUEUE_PROJECTION} from products p join stores s on s.id=p.store_id left join product_review_versions r on r.id=p.current_review_version_id and r.product_id=p.id and r.store_id=p.store_id left join product_templates t on t.store_id=p.store_id and t.product_id=p.id left join manufacturing_profiles mp on mp.store_id=p.store_id left join policy_governance_resources br on br.resource_type='brand' and br.id=(case when r.status='pending' and (r.snapshot->'product') ? 'brand_id' then case when coalesce(r.snapshot #>> '{product,brand_id}','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then (r.snapshot #>> '{product,brand_id}')::uuid else null end else p.brand_id end) left join policy_governance_resources lic on lic.resource_type='ip_license' and lic.id=(case when r.status='pending' and (r.snapshot->'product') ? 'ip_license_id' then case when coalesce(r.snapshot #>> '{product,ip_license_id}','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then (r.snapshot #>> '{product,ip_license_id}')::uuid else null end else p.ip_license_id end) where ${where.join(" and ")} order by p.updated_at desc,p.id desc limit $${params.length}), counts as (select count(*) filter(where p.status='pending_review' or (p.status='active' and r.status='pending'))::integer pending_review,count(*) filter(where p.status='active')::integer active,count(*) filter(where p.status='rejected')::integer rejected,count(*) filter(where p.status='suspended')::integer suspended from products p left join product_review_versions r on r.id=p.current_review_version_id and r.product_id=p.id and r.store_id=p.store_id) select coalesce((select jsonb_agg(row_to_json(page)) from page),'[]'::jsonb) items,(select row_to_json(counts) from counts) counts`,params)).rows[0];const rows=Array.isArray(single?.items)?single.items:[],pageRows=rows.slice(0,query.limit),last=pageRows.at(-1),countRow=single?.counts??{};const counts={pending_review:Number(countRow.pending_review??0),active:Number(countRow.active??0),rejected:Number(countRow.rejected??0),suspended:Number(countRow.suspended??0)};return{items:pageRows.map(reviewQueueItem),nextCursor:rows.length>query.limit&&last?encodeProductReviewQueueCursor(last.cursor_updated_at,last.id,actorId,query.status):null,counts};},
    reviewProduct(actorId,productId,reviewVersionId,decision,reason,key){return database.run(tx=>reviewOne(tx,actorId,productId,reviewVersionId,decision,reason,key));},
    reviewProductsBatch(actorId,input){return database.run(async tx=>{
      const fingerprint=productMutationFingerprint(`review.batch.${input.decision}`,actorId,null,{reason:input.reason,items:input.items}),auditKey=reviewBatchAuditKey(actorId,input.idempotencyKey),replay=first(await tx.query<Row>(`select b.*,a.id audit_id,a.actor_id::text audit_actor_id,a.permission audit_permission,a.action audit_action,a.resource_type audit_resource_type,a.resource_id audit_resource_id,a.before_state audit_before_state,a.after_state audit_after_state,a.metadata audit_metadata from platform_product_review_batches b left join platform_admin_audit_events a on a.source_event_key=$3 where b.actor_id=$1::uuid and b.idempotency_key=$2::uuid`,[actorId,input.idempotencyKey,auditKey]));
      if(replay){if(String(replay.request_fingerprint)!==fingerprint)throw mutationConflict();const before=object(replay.audit_before_state),after=object(replay.audit_after_state),metadata=object(replay.audit_metadata),valid=Boolean(replay.audit_id)&&String(replay.audit_actor_id)===actorId&&replay.audit_permission==="platform.catalog.review"&&replay.audit_action===`product_review.batch.${input.decision}`&&replay.audit_resource_type==="product_review_batch"&&String(replay.audit_resource_id)===String(replay.id)&&before.status==="running"&&after.status===replay.status&&number(after.total_count)===number(replay.total_count)&&number(after.succeeded_count)===number(replay.succeeded_count)&&number(after.failed_count)===number(replay.failed_count)&&metadata.request_fingerprint===fingerprint&&metadata.product_review_batch_summary_id===String(replay.id)&&metadata.idempotency_key===input.idempotencyKey;if(!valid)throw productGovernanceError("批量商品审核回执缺少匹配的不可变平台审计",409,"PRODUCT_REVIEW_BATCH_AUDIT_INVALID");const items=(await tx.query<Row>("select * from platform_product_review_batch_items where batch_id=$1::uuid order by created_at,id",[replay.id])).rows,invalid=first(await tx.query<{count:string}>(`select count(*)::text count from platform_product_review_batch_items i left join platform_admin_audit_events a on a.source_event_key='product-review-batch-item-audit:'||i.batch_id::text||':'||i.id::text where i.batch_id=$1::uuid and i.status='succeeded' and not(a.id is not null and a.actor_id=$2::uuid and a.permission='platform.catalog.review' and a.action='product_review.'||$3 and a.resource_type='catalog_product' and a.resource_id=i.product_id::text and a.before_state->>'product_status'='pending_review' and a.after_state->>'product_status'=case when $3='approve' then 'active' else 'rejected' end and a.metadata->>'review_version_id'=i.review_version_id::text and a.metadata->>'product_review_batch_item_id'=i.id::text and a.metadata->>'request_fingerprint'=$4)`,[replay.id,actorId,input.decision,fingerprint]));if(number(invalid?.count)>0)throw productGovernanceError("批量商品审核成功项缺少匹配的不可变平台审计",409,"PRODUCT_REVIEW_BATCH_ITEM_AUDIT_INVALID");return{batch:replay,items,replayed:true};}
      if(first(await tx.query<Row>("select id from platform_admin_audit_events where source_event_key=$1",[auditKey])))throw productGovernanceError("批量商品审核审计键已被其他记录占用",409,"PRODUCT_REVIEW_BATCH_AUDIT_CONFLICT");
      const batch=first(await tx.query<Row>(`insert into platform_product_review_batches(actor_id,decision,reason,idempotency_key,request_fingerprint,total_count) values($1::uuid,$2,$3,$4::uuid,$5,$6) returning *`,[actorId,input.decision,input.reason,input.idempotencyKey,fingerprint,input.items.length]));if(!batch)throw productGovernanceError("批量审核创建失败",500);
      let succeeded=0,failed=0;const results:Row[]=[];for(const item of input.items){await tx.query("savepoint platform_product_review_item");try{await reviewOneCore(tx,actorId,item.product_id,item.review_version_id,input.decision,input.reason);const row=first(await tx.query<Row>("insert into platform_product_review_batch_items(batch_id,product_id,review_version_id,status) values($1::uuid,$2::uuid,$3::uuid,'succeeded') returning *",[batch.id,item.product_id,item.review_version_id]));if(!row)throw productGovernanceError("批量审核项目写入失败",500,"PRODUCT_REVIEW_BATCH_ITEM_WRITE_FAILED");await appendPlatformReviewAudit(tx,{actorId,decision:input.decision,productId:item.product_id,reviewVersionId:item.review_version_id,reason:input.reason,key:reviewBatchItemAuditKey(String(batch.id),String(row.id)),fingerprint,metadata:{product_review_batch_id:String(batch.id),product_review_batch_item_id:String(row.id)}});await tx.query("release savepoint platform_product_review_item");results.push(row);succeeded+=1;}catch(error){await tx.query("rollback to savepoint platform_product_review_item");await tx.query("release savepoint platform_product_review_item");const row=first(await tx.query<Row>("insert into platform_product_review_batch_items(batch_id,product_id,review_version_id,status,error_message) values($1::uuid,$2::uuid,$3::uuid,'failed',$4) returning *",[batch.id,item.product_id,item.review_version_id,error instanceof Error?error.message:"处理失败"]));if(row)results.push(row);failed+=1;}}
      const status=failed===0?"completed":succeeded===0?"failed":"partial",complete=first(await tx.query<Row>("update platform_product_review_batches set status=$2,succeeded_count=$3,failed_count=$4,completed_at=now() where id=$1::uuid returning *",[batch.id,status,succeeded,failed]));if(!complete)throw productGovernanceError("批量审核结果写入失败",500,"PRODUCT_REVIEW_BATCH_COMPLETE_FAILED");await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata) values($1::uuid,'platform.catalog.review',$2,'product_review_batch',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,[actorId,`product_review.batch.${input.decision}`,String(batch.id),auditKey,input.reason,JSON.stringify({status:"running",total_count:input.items.length}),JSON.stringify({status,total_count:input.items.length,succeeded_count:succeeded,failed_count:failed}),JSON.stringify({request_fingerprint:fingerprint,product_review_batch_summary_id:String(batch.id),idempotency_key:input.idempotencyKey})]);return{batch:complete,items:results,replayed:false};
    });},
  };
}

function nowIso():string{return new Date().toISOString();}
async function variantReplay(tx:QueryExecutor,input:{actorId:string;storeId:string;productId:string;action:string;key:string;fingerprint:string;legacyFingerprint:string}):Promise<ProductVariant|null>{const row=first(await tx.query<Row>("select * from product_mutation_idempotency where actor_id=$1::uuid and action=$2 and idempotency_key=$3::uuid",[input.actorId,input.action,input.key]));if(!row)return null;if(String(row.store_id)!==input.storeId||String(row.product_id)!==input.productId||![input.fingerprint,input.legacyFingerprint].includes(String(row.request_fingerprint)))throw mutationConflict();return variant(object(row.response_payload));}
async function rememberVariant(tx:QueryExecutor,input:{actorId:string;storeId:string;action:string;key:string;fingerprint:string;productId:string;response:unknown}){await tx.query("insert into product_mutation_idempotency(actor_id,store_id,action,idempotency_key,request_fingerprint,product_id,response_payload) values($1::uuid,$2::uuid,$3,$4::uuid,$5,$6::uuid,$7::jsonb)",[input.actorId,input.storeId,input.action,input.key,input.fingerprint,input.productId,JSON.stringify(input.response)]);}
async function stageActiveProductVariants(
  tx: QueryExecutor,
  storeId: string,
  actorId: string,
  managed: MerchantProduct,
  candidates: readonly ProductVariantInput[],
  mode: "create" | "generate",
): Promise<{ readonly items: readonly ProductVariant[]; readonly skipped: number; readonly reviewVersionId: string | null }> {
  const liveVariants = await loadVariants(tx, managed.id);
  const liveTemplate = await loadTemplate(tx, storeId, managed.id);
  const pendingChange = Boolean(managed.current_review_version_id && managed.current_review_version_id !== managed.approved_review_version_id);
  let baseProduct: MerchantProduct = managed;
  let baseVariants: ProductVariant[] = liveVariants;
  if (pendingChange && managed.current_review_version_id) {
    const priorPending = first(await tx.query<Row>(
      "select snapshot from product_review_versions where id=$1::uuid and product_id=$2::uuid and status='pending'",
      [managed.current_review_version_id, managed.id],
    ));
    if (priorPending) {
      const snap = object(priorPending.snapshot);
      if (snap.product && typeof snap.product === "object") {
        baseProduct = { ...managed, ...(snap.product as Record<string, unknown>) } as MerchantProduct;
      }
      if (Array.isArray(snap.variants)) {
        baseVariants = snap.variants.map(item => variant(object(item)));
      }
    }
  }
  const existingSkus = new Set(baseVariants.map(item => item.sku?.trim().toLowerCase()).filter(Boolean));
  const existingBarcodes = new Set(baseVariants.map(item => item.barcode?.trim().toLowerCase()).filter(Boolean));
  const existingSignatures = new Set(baseVariants.map(item => variantAttributeSignature(item.attributes)).filter(Boolean));
  const stampedAt = nowIso();
  const stagedNew: ProductVariant[] = [];
  let skipped = 0;
  for (const candidate of candidates) {
    const signature = variantAttributeSignature(candidate.attributes);
    if (mode === "generate" && signature && existingSignatures.has(signature)) {
      skipped += 1;
      continue;
    }
    if (signature && existingSignatures.has(signature)) {
      throw productGovernanceError("SKU、条码或规格属性组合已存在", 409, "PRODUCT_UNIQUE_CONFLICT");
    }
    const skuKey = candidate.sku?.trim().toLowerCase() || "";
    const barcodeKey = candidate.barcode?.trim().toLowerCase() || "";
    if ((skuKey && existingSkus.has(skuKey)) || (barcodeKey && existingBarcodes.has(barcodeKey))) {
      throw productGovernanceError("SKU、条码或规格属性组合已存在", 409, "PRODUCT_UNIQUE_CONFLICT");
    }
    if (baseVariants.length + stagedNew.length >= 500) {
      throw productGovernanceError("单个商品最多保留 500 个规格，请先删除不再使用的规格", 409, "PRODUCT_VARIANT_LIMIT_EXCEEDED");
    }
    const proposed: ProductVariant = {
      id: randomUUID(),
      product_id: managed.id,
      name: candidate.name,
      sku: candidate.sku,
      barcode: candidate.barcode,
      image_url: candidate.image_url,
      attributes: { ...candidate.attributes },
      price: candidate.price,
      price_version: randomUUID(),
      price_updated_at: stampedAt,
      stock: candidate.stock,
      low_stock_threshold: candidate.low_stock_threshold,
      weight_grams: candidate.weight_grams,
      manufacturing_spec: { ...candidate.manufacturing_spec },
      created_at: stampedAt,
      updated_at: stampedAt,
      review_status: "pending_review",
    };
    stagedNew.push(proposed);
    if (signature) existingSignatures.add(signature);
    if (skuKey) existingSkus.add(skuKey);
    if (barcodeKey) existingBarcodes.add(barcodeKey);
  }
  if (!stagedNew.length) {
    return { items: [], skipped, reviewVersionId: null };
  }
  if (pendingChange && managed.current_review_version_id) {
    await tx.query("update product_review_versions set status='withdrawn' where id=$1::uuid and product_id=$2::uuid and status='pending'", [managed.current_review_version_id, managed.id]);
  }
  let baseId = managed.approved_review_version_id;
  if (!baseId) {
    const baselineSnapshot = buildProductReviewSnapshot(managed, liveVariants, liveTemplate);
    const baseline = first(await tx.query<Row>(
      `insert into product_review_versions(product_id,store_id,version,status,snapshot,submitted_by,submitted_at,reviewed_by,reviewed_at)
       values($1::uuid,$2::uuid,coalesce((select max(version) from product_review_versions where product_id=$1::uuid),0)+1,'approved',$3::jsonb,$4::uuid,$5::timestamptz,$6::uuid,$7::timestamptz) returning *`,
      [managed.id, storeId, JSON.stringify(baselineSnapshot), actorId, managed.created_at, managed.reviewed_by, managed.reviewed_at],
    ));
    baseId = baseline ? String(baseline.id) : null;
  }
  const latest = first(await tx.query<{ version: number }>("select version from product_review_versions where product_id=$1::uuid order by version desc limit 1", [managed.id]));
  const combinedVariants = [...baseVariants, ...stagedNew.map(({ review_status: _rs, review_version_id: _rv, ...clean }) => { void _rs; void _rv; return clean; })];
  const proposalProduct = { ...baseProduct, status: "pending_review", submitted_at: stampedAt } as MerchantProduct;
  const snapshot = buildProductReviewSnapshot(proposalProduct, combinedVariants, liveTemplate);
  const createdVersion = first(await tx.query<Row>(
    `insert into product_review_versions(product_id,store_id,version,base_version_id,status,snapshot,submitted_by,submitted_at)
     values($1::uuid,$2::uuid,$3,$4::uuid,'pending',$5::jsonb,$6::uuid,$7::timestamptz) returning *`,
    [managed.id, storeId, number(latest?.version) + 1, baseId, JSON.stringify(snapshot), actorId, stampedAt],
  ));
  if (!createdVersion) throw productGovernanceError("审核版本创建失败", 500, "PRODUCT_REVIEW_VERSION_FAILED");
  const reviewVersionId = String(createdVersion.id);
  await tx.query(
    "update products set current_review_version_id=$2::uuid,approved_review_version_id=$3::uuid,review_reason=null,updated_at=now() where id=$1::uuid and store_id=$4::uuid",
    [managed.id, reviewVersionId, baseId, storeId],
  );
  return {
    items: stagedNew.map(item => ({ ...item, review_status: "pending_review" as const, review_version_id: reviewVersionId })),
    skipped,
    reviewVersionId,
  };
}
async function generateVariantMutation(tx:QueryExecutor,storeId:string,actorId:string,productId:string,input:ProductVariantGenerationInput):Promise<ProductVariantMutationResult<ProductVariantGenerationResult>>{
  const action="variant.generate",fingerprint=productMutationFingerprint(action,storeId,productId,input.candidates);
  const receipt=first(await tx.query<Row>("select * from product_mutation_idempotency where actor_id=$1::uuid and action=$2 and idempotency_key=$3::uuid",[actorId,action,input.idempotencyKey]));
  if(receipt){if(String(receipt.store_id)!==storeId||String(receipt.product_id)!==productId||String(receipt.request_fingerprint)!==fingerprint)throw mutationConflict();const payload=object(receipt.response_payload);return{item:{items:Array.isArray(payload.items)?payload.items.map(item=>variant(item as Row)):[],skipped:number(payload.skipped),...(payload.review_status==="pending_review"?{review_status:"pending_review" as const}:{}),...(payload.review_version_id?{review_version_id:String(payload.review_version_id)}:{})},replayed:true};}
  const managed=await assertProduct(tx,storeId,productId,true);if(["pending_review","suspended"].includes(managed.status))throw productGovernanceError("审核或治理中的商品不能生成规格",409,"PRODUCT_VARIANT_LOCKED");
  if(managed.status==="active"){
    const staged=await stageActiveProductVariants(tx,storeId,actorId,managed,input.candidates,"generate");
    const response:ProductVariantGenerationResult={items:staged.items,skipped:staged.skipped,...(staged.reviewVersionId?{review_status:"pending_review" as const,review_version_id:staged.reviewVersionId}:{})};
    await rememberVariant(tx,{actorId,storeId,action,key:input.idempotencyKey,fingerprint,productId,response});
    return{item:response,replayed:false};
  }
  const existing=await loadVariants(tx,productId),signatures=new Set(existing.map(item=>variantAttributeSignature(item.attributes)).filter(Boolean));const items:ProductVariant[]=[];let skipped=0;
  for(const candidate of input.candidates){const signature=variantAttributeSignature(candidate.attributes);if(signature&&signatures.has(signature)){skipped+=1;continue;}let row:Row|null;try{row=first(await tx.query<Row>(`insert into product_variants(id,product_id,name,sku,barcode,image_url,attributes,price,stock,low_stock_threshold,weight_grams,manufacturing_spec) values(gen_random_uuid(),$1::uuid,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11::jsonb) returning *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') version_updated_at`,[productId,candidate.name,candidate.sku,candidate.barcode,candidate.image_url,JSON.stringify(candidate.attributes),candidate.price,candidate.stock,candidate.low_stock_threshold,candidate.weight_grams,JSON.stringify(candidate.manufacturing_spec)]));}catch(error){constraintError(error);}if(!row)throw productGovernanceError("商品规格生成失败",500);const saved=variant(row);items.push(saved);if(signature)signatures.add(signature);await appendMovement(tx,{storeId,product:managed,variant:saved,previous:null,next:saved.stock,source:"variant_generation",reason:"批量生成商品规格",actorId});}
  if(items.length)await tx.query("update product_templates set status='draft',version=version+1,updated_at=now() where product_id=$1::uuid and status='active'",[productId]);const response={items,skipped};await rememberVariant(tx,{actorId,storeId,action,key:input.idempotencyKey,fingerprint,productId,response});return{item:response,replayed:false};
}
async function variantMutation(tx:QueryExecutor,action:string,storeId:string,actorId:string,productId:string,variantId:string|null,input:ProductVariantInput,expectedUpdatedAt:string|null,key:string){
  const fingerprint=productMutationFingerprint(action,storeId,productId,{variant_id:variantId,expected_updated_at:expectedUpdatedAt,input}),legacyFingerprint=productMutationFingerprint(action,storeId,variantId,input),replay=await variantReplay(tx,{actorId,storeId,productId,action,key,fingerprint,legacyFingerprint});
  if(replay)return{item:replay,replayed:true};
  const managed=await assertProduct(tx,storeId,productId,true);
  if(managed.status==="suspended")throw productGovernanceError("审核或治理中的商品不能修改规格",409,"PRODUCT_VARIANT_LOCKED");
  if(!variantId&&managed.status==="pending_review")throw productGovernanceError("审核或治理中的商品不能修改规格",409,"PRODUCT_VARIANT_LOCKED");
  if(!variantId&&managed.status==="active"){
    const staged=await stageActiveProductVariants(tx,storeId,actorId,managed,[input],"create");
    const created=staged.items[0];
    if(!created)throw productGovernanceError("商品规格提交审核失败",500);
    await rememberVariant(tx,{actorId,storeId,action,key,fingerprint,productId,response:created});
    return{item:created,replayed:false};
  }
  let row:Row|null;let previous:number|null=null;let shouldDeactivateTemplate=!variantId;
  try{
    if(variantId){
      const current=first(await tx.query<Row>(`select *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') version_updated_at from product_variants where id=$1::uuid and product_id=$2::uuid for update`,[variantId,productId]));
      if(!current)throw productGovernanceError("商品规格不存在",404,"PRODUCT_VARIANT_NOT_FOUND");
      if(String(current.version_updated_at)!==expectedUpdatedAt)throw productGovernanceError("规格或库存已被其他操作修改，请刷新后重试",409,"PRODUCT_VARIANT_STATE_CONFLICT");
      const currentVariant=variant(current);
      const attributesChanged=productMutationFingerprint("variant.attributes",storeId,productId,currentVariant.attributes)!==productMutationFingerprint("variant.attributes",storeId,productId,input.attributes);
      const manufacturingSpecChanged=productMutationFingerprint("variant.manufacturing_spec",storeId,productId,stripVariantSaleControlKeys(currentVariant.manufacturing_spec))!==productMutationFingerprint("variant.manufacturing_spec",storeId,productId,stripVariantSaleControlKeys(input.manufacturing_spec));
      const stockOnlyUpdate=!attributesChanged&&!manufacturingSpecChanged&&currentVariant.name===input.name&&currentVariant.sku===input.sku&&currentVariant.barcode===input.barcode&&currentVariant.image_url===input.image_url&&currentVariant.price===input.price&&currentVariant.weight_grams===input.weight_grams;
      if(managed.status==="pending_review"&&!stockOnlyUpdate)throw productGovernanceError("审核中的商品仅允许调整库存和低库存预警，不能修改规格内容或价格",409,"PRODUCT_VARIANT_LOCKED");
      if(managed.status==="active"){
        const approvedVariantRow=managed.approved_review_version_id
          ? first(await tx.query<{ price: string | null }>(
              `select elem->>'price' as price from product_review_versions v,
                lateral jsonb_array_elements(case when jsonb_typeof(v.snapshot->'variants')='array' then v.snapshot->'variants' else '[]'::jsonb end) elem
               where v.id=$1::uuid and v.product_id=$2::uuid and elem->>'id'=$3 limit 1`,
              [managed.approved_review_version_id, productId, variantId],
            ))
          : null;
        const baselineVariantPrice=approvedVariantRow?.price!=null?Number(approvedVariantRow.price):null;
        const variantTier=classifyVariantEditReviewTier(currentVariant,input,baselineVariantPrice);
        if(variantTier.tier==="review_required"){
          throw productGovernanceError("在售商品仅支持免审修改库存、预警阈值、停复售及 ±20% 内调价；修改规格名称、图片、物理属性或超幅调价需调整商品版本并提交审核",409,"PRODUCT_VARIANT_REVIEW_REQUIRED");
        }
      }
      shouldDeactivateTemplate=attributesChanged||manufacturingSpecChanged;
      previous=number(current.stock);
      row=first(await tx.query<Row>(`update product_variants set name=$3,sku=$4,barcode=$5,image_url=$6,attributes=$7::jsonb,price=$8,stock=$9,low_stock_threshold=$10,weight_grams=$11,manufacturing_spec=$12::jsonb,price_version=case when price<>$8 then gen_random_uuid() else price_version end,price_updated_at=case when price<>$8 then now() else price_updated_at end,updated_at=now() where id=$1::uuid and product_id=$2::uuid returning *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') version_updated_at`,[variantId,productId,input.name,input.sku,input.barcode,input.image_url,JSON.stringify(input.attributes),input.price,input.stock,input.low_stock_threshold,input.weight_grams,JSON.stringify(input.manufacturing_spec)]));
    }else{
      row=first(await tx.query<Row>(`insert into product_variants(id,product_id,name,sku,barcode,image_url,attributes,price,stock,low_stock_threshold,weight_grams,manufacturing_spec) values(gen_random_uuid(),$1::uuid,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11::jsonb) returning *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') version_updated_at`,[productId,input.name,input.sku,input.barcode,input.image_url,JSON.stringify(input.attributes),input.price,input.stock,input.low_stock_threshold,input.weight_grams,JSON.stringify(input.manufacturing_spec)]));
    }
  }catch(error){constraintError(error);}
  if(!row)throw productGovernanceError("商品规格保存失败",500);
  const saved=variant(row);
  await appendMovement(tx,{storeId,product:managed,variant:saved,previous,next:saved.stock,source:"manual",reason:variantId?"商家编辑规格库存":"新增商品规格",actorId});
  if(shouldDeactivateTemplate)await tx.query("update product_templates set status='draft',version=version+1,updated_at=now() where product_id=$1::uuid and status='active'",[productId]);
  await rememberVariant(tx,{actorId,storeId,action,key,fingerprint,productId,response:saved});
  return{item:saved,replayed:false};
}
async function deleteVariantMutation(tx:QueryExecutor,storeId:string,actorId:string,productId:string,variantId:string,expectedUpdatedAt:string,key:string){const action="variant.delete",fingerprint=productMutationFingerprint(action,storeId,productId,{variant_id:variantId,expected_updated_at:expectedUpdatedAt}),legacyFingerprint=productMutationFingerprint(action,storeId,variantId,{}),receipt=first(await tx.query<Row>("select * from product_mutation_idempotency where actor_id=$1::uuid and action=$2 and idempotency_key=$3::uuid",[actorId,action,key]));if(receipt){if(String(receipt.store_id)!==storeId||String(receipt.product_id)!==productId||![fingerprint,legacyFingerprint].includes(String(receipt.request_fingerprint)))throw mutationConflict();return{item:{id:variantId},replayed:true};}const managed=await assertProduct(tx,storeId,productId,true);if(["pending_review","suspended"].includes(managed.status))throw productGovernanceError("审核或治理中的商品不能删除规格",409,"PRODUCT_VARIANT_LOCKED");const row=first(await tx.query<Row>(`select *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') version_updated_at from product_variants where id=$1::uuid and product_id=$2::uuid for update`,[variantId,productId]));if(!row)throw productGovernanceError("商品规格不存在",404,"PRODUCT_VARIANT_NOT_FOUND");if(String(row.version_updated_at)!==expectedUpdatedAt)throw productGovernanceError("规格或库存已被其他操作修改，请刷新后重试",409,"PRODUCT_VARIANT_STATE_CONFLICT");const current=variant(row);await appendMovement(tx,{storeId,product:managed,variant:current,previous:current.stock,next:null,source:"manual",reason:"删除商品规格",actorId});await tx.query("delete from product_variants where id=$1::uuid",[variantId]);const response={id:variantId};await rememberVariant(tx,{actorId,storeId,action,key,fingerprint,productId,response});return{item:response,replayed:false};}
function reviewAuditKey(actorId:string,key:string):string{return`product-review-audit:${actorId}:${key}`;}
function reviewBatchAuditKey(actorId:string,key:string):string{return`product-review-batch-audit:${actorId}:${key}`;}
function reviewBatchItemAuditKey(batchId:string,itemId:string):string{return`product-review-batch-item-audit:${batchId}:${itemId}`;}
// Approval must not create a product that is "active" for the store and platform but filtered out of the public catalogue
// (catalog-read-repository productVisibilityFrom). Brand/IP licence authority is enforced by database triggers on the update itself.
async function marketVisibilityBlockers(tx:QueryExecutor,productId:string):Promise<string[]>{const row=first(await tx.query<Row>(`select coalesce(s.qualification_expires_at>now(),false) store_qualified,p.brand_rights_current and p.ip_rights_current rights_current,
  exists(select 1 from product_categories c where c.id=p.category_id and c.status='active' and c.allows_products=true and c.name=p.category) category_ok
  from products p join stores s on s.id=p.store_id where p.id=$1::uuid`,[productId]));if(!row)return["商品不存在"];const blockers:string[]=[];
  if(row.store_qualified!==true)blockers.push("店铺资质已过期或未设置有效期");if(row.category_ok!==true)blockers.push("商品分类已停用、不允许挂商品或分类名称不一致");
  if(row.rights_current!==true)blockers.push("品牌或 IP 授权状态不是当前有效");return blockers;}
function reviewedProductStatus(decision:"approve"|"reject"):"active"|"rejected"{return decision==="approve"?"active":"rejected";}
function reviewedVersionStatus(decision:"approve"|"reject"):"approved"|"rejected"{return decision==="approve"?"approved":"rejected";}
async function appendPlatformReviewAudit(tx:QueryExecutor,input:{actorId:string;decision:"approve"|"reject";productId:string;reviewVersionId:string;reason:string;key:string;fingerprint:string;metadata:Readonly<Record<string,unknown>>}):Promise<void>{await tx.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata) values($1::uuid,'platform.catalog.review',$2,'catalog_product',$3,$4,$5,$6::jsonb,$7::jsonb,$8::jsonb)`,[input.actorId,`product_review.${input.decision}`,input.productId,input.key,input.reason,JSON.stringify({product_status:"pending_review",review_version_status:"pending"}),JSON.stringify({product_status:reviewedProductStatus(input.decision),review_version_status:reviewedVersionStatus(input.decision)}),JSON.stringify({request_fingerprint:input.fingerprint,review_version_id:input.reviewVersionId,...input.metadata})]);}
async function reviewReplay(tx:QueryExecutor,input:{actorId:string;storeId:string;productId:string;reviewVersionId:string;decision:"approve"|"reject";key:string;fingerprint:string}):Promise<MerchantProduct|null>{const auditKey=reviewAuditKey(input.actorId,input.key),row=first(await tx.query<Row>(`select r.*,a.id audit_id,a.actor_id::text audit_actor_id,a.permission audit_permission,a.action audit_action,a.resource_type audit_resource_type,a.resource_id audit_resource_id,a.before_state audit_before_state,a.after_state audit_after_state,a.metadata audit_metadata from product_mutation_idempotency r left join platform_admin_audit_events a on a.source_event_key=$4 where r.actor_id=$1::uuid and r.action='review' and r.idempotency_key=$2::uuid and r.product_id=$3::uuid`,[input.actorId,input.key,input.productId,auditKey]));if(!row)return null;if(String(row.store_id)!==input.storeId||String(row.request_fingerprint)!==input.fingerprint)throw mutationConflict();const before=object(row.audit_before_state),after=object(row.audit_after_state),metadata=object(row.audit_metadata),valid=Boolean(row.audit_id)&&String(row.audit_actor_id)===input.actorId&&row.audit_permission==="platform.catalog.review"&&row.audit_action===`product_review.${input.decision}`&&row.audit_resource_type==="catalog_product"&&String(row.audit_resource_id)===input.productId&&before.product_status==="pending_review"&&before.review_version_status==="pending"&&after.product_status===reviewedProductStatus(input.decision)&&after.review_version_status===reviewedVersionStatus(input.decision)&&metadata.request_fingerprint===input.fingerprint&&metadata.review_version_id===input.reviewVersionId&&metadata.product_review_receipt_key===input.key;if(!valid)throw productGovernanceError("商品审核回执缺少匹配的不可变平台审计",409,"PRODUCT_REVIEW_AUDIT_INVALID");return product(object(row.response_payload));}
/** Product content a store edits; a change to a live product carries all of them in its pending review version. */
const STAGED_FIELDS=["sku","name","category","category_id","brand_id","ip_license_id","catalog_attributes","resource_type","description","cover_url","gallery","base_price","currency","delivery_min_days","delivery_max_days","after_sales_summary","shipping_method","shipping_fee","customizable","customization_schema","metadata"] as const;
async function reviewChangeRequest(tx:QueryExecutor,actorId:string,row:Row,current:MerchantProduct,reviewVersionId:string,decision:"approve"|"reject",reason:string):Promise<MerchantProduct>{
  const version=first(await tx.query<Row>("update product_review_versions set status=$3,reviewed_by=$4::uuid,reviewed_at=now(),review_reason=$5 where id=$1::uuid and product_id=$2::uuid and status='pending' returning *",[reviewVersionId,current.id,decision==="approve"?"approved":"rejected",actorId,reason||null]));
  if(!version)throw productGovernanceError("审核版本已经变化",409,"PRODUCT_REVIEW_VERSION_CONFLICT");
  let updated:Row|null=null;
  if(decision==="reject"){
    // The approved version keeps selling; the store sees why its change was not accepted.
    updated=first(await tx.query<Row>("update products set current_review_version_id=approved_review_version_id,reviewed_by=$2::uuid,reviewed_at=now(),review_reason=$3,updated_at=now() where id=$1::uuid returning *",[current.id,actorId,reason]));
  }else{
    const proposal=object(object(version.snapshot).product);
    if(String(proposal.id)!==current.id||String(proposal.store_id)!==current.store_id)throw productGovernanceError("审核版本内容与商品不一致",409,"PRODUCT_REVIEW_VERSION_CONFLICT");
    try{updated=first(await tx.query<Row>(`update products set sku=$3,name=$4,category=$5,category_id=$6::uuid,brand_id=$7::uuid,ip_license_id=$8::uuid,catalog_attributes=$9::jsonb,resource_type=$10,description=$11,cover_url=$12,gallery=$13::jsonb,base_price=$14,currency=$15,delivery_min_days=$16,delivery_max_days=$17,after_sales_summary=$18,shipping_method=$19,shipping_fee=$20,customizable=$21,customization_schema=$22::jsonb,status=$23,metadata=$24::jsonb,
      reviewed_by=$25::uuid,reviewed_at=now(),review_reason=null,approved_review_version_id=$26::uuid,price_version=case when base_price<>$14 then gen_random_uuid() else price_version end,price_updated_at=case when base_price<>$14 then now() else price_updated_at end,updated_at=now()
      where id=$1::uuid and store_id=$2::uuid returning *`,[current.id,current.store_id,...mutationSqlValues({...proposal,status:"active"}),actorId,reviewVersionId]));}catch(error){constraintError(error);}
    const rawProposedVariants = Array.isArray(object(version.snapshot).variants) ? (object(version.snapshot).variants as unknown[]) : [];
    let activatedNewVariants = 0;
    for (const rawEntry of rawProposedVariants) {
      const entry = object(rawEntry);
      const entryId = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : null;
      if (!entryId) continue;
      const existsRow = first(await tx.query<{ id: string }>("select id from product_variants where id=$1::uuid and product_id=$2::uuid", [entryId, current.id]));
      if (existsRow) continue;
      let inserted: Row | null = null;
      try {
        inserted = first(await tx.query<Row>(
          `insert into product_variants(id,product_id,name,sku,barcode,image_url,attributes,price,stock,low_stock_threshold,weight_grams,manufacturing_spec)
           values($1::uuid,$2::uuid,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12::jsonb)
           returning *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') version_updated_at`,
          [
            entryId, current.id, String(entry.name ?? ""), entry.sku ? String(entry.sku) : null, entry.barcode ? String(entry.barcode) : null,
            entry.image_url ? String(entry.image_url) : null, JSON.stringify(object(entry.attributes)), number(entry.price),
            number(entry.stock), number(entry.low_stock_threshold ?? 5), entry.weight_grams == null ? null : number(entry.weight_grams),
            JSON.stringify(object(entry.manufacturing_spec)),
          ],
        ));
      } catch (error) { constraintError(error); }
      if (inserted) {
        activatedNewVariants += 1;
        const savedVariant = variant(inserted);
        await appendMovement(tx, {
          storeId: current.store_id, product: current, variant: savedVariant,
          previous: null, next: savedVariant.stock, source: "review_approval", reason: "商品规格变更审核通过生效", actorId,
        });
      }
    }
    if (activatedNewVariants > 0) {
      await tx.query("update product_templates set status='draft',version=version+1,updated_at=now() where product_id=$1::uuid and status='active'", [current.id]);
    }
    // Same gate as a first approval, evaluated on the content that is about to be sold; failure rolls the whole review back.
    const blockers=await marketVisibilityBlockers(tx,current.id);
    if(blockers.length)throw productGovernanceError(`审核通过后商品仍不会在 APP 展示：${blockers.join("；")}`,409,"PRODUCT_NOT_MARKET_VISIBLE");
  }
  if(!updated)throw productGovernanceError("商品审核失败",500);
  return product({ ...updated,stores:row.stores,review_version:version });
}
async function reviewOneCore(tx:QueryExecutor,actorId:string,productId:string,reviewVersionId:string,decision:"approve"|"reject",reason:string):Promise<MerchantProduct>{const row=first(await tx.query<Row>("select p.*,to_jsonb(s.*) stores from products p join stores s on s.id=p.store_id where p.id=$1::uuid for update",[productId]));if(!row)throw productGovernanceError("商品不存在",404,"PRODUCT_NOT_FOUND");const current=product(row);const changeRequest=current.status==="active"&&current.current_review_version_id===reviewVersionId&&current.current_review_version_id!==current.approved_review_version_id;if((current.status!=="pending_review"&&!changeRequest)||current.current_review_version_id!==reviewVersionId)throw productGovernanceError("商品审核版本已经变化，请刷新后重新核对",409,"PRODUCT_REVIEW_VERSION_CONFLICT");if(String(object(row.stores).status)!=="active")throw productGovernanceError("商品所属店铺不是正常营业状态",409,"PRODUCT_STORE_NOT_ACTIVE");if(decision==="reject"&&reason.length<4)throw productGovernanceError("驳回时请填写明确原因");if(changeRequest)return reviewChangeRequest(tx,actorId,row,current,reviewVersionId,decision,reason);if(decision==="approve"){const blockers=await marketVisibilityBlockers(tx,productId);if(blockers.length)throw productGovernanceError(`审核通过后商品仍不会在 APP 展示：${blockers.join("；")}`,409,"PRODUCT_NOT_MARKET_VISIBLE");}const version=first(await tx.query<Row>("update product_review_versions set status=$3,reviewed_by=$4::uuid,reviewed_at=now(),review_reason=$5 where id=$1::uuid and product_id=$2::uuid and status='pending' returning *",[reviewVersionId,productId,decision==="approve"?"approved":"rejected",actorId,reason||null]));if(!version)throw productGovernanceError("审核版本已经变化",409,"PRODUCT_REVIEW_VERSION_CONFLICT");let updated:Row|null;try{updated=first(await tx.query<Row>("update products set status=$2,reviewed_by=$3::uuid,reviewed_at=now(),review_reason=$4,approved_review_version_id=case when $2='active' then $5::uuid else approved_review_version_id end,updated_at=now() where id=$1::uuid returning *",[productId,decision==="approve"?"active":"rejected",actorId,reason||null,reviewVersionId]));}catch(error){constraintError(error);}if(!updated)throw productGovernanceError("商品审核失败",500);return product({ ...updated,stores:row.stores,review_version:version });}
async function reviewOne(tx:QueryExecutor,actorId:string,productId:string,reviewVersionId:string,decision:"approve"|"reject",reason:string,key:string):Promise<{product:MerchantProduct;replayed:boolean}>{const source=first(await tx.query<Row>("select store_id from products where id=$1::uuid",[productId]));if(!source)throw productGovernanceError("商品不存在",404,"PRODUCT_NOT_FOUND");const storeId=String(source.store_id),fingerprint=productMutationFingerprint("review",storeId,productId,{reviewVersionId,decision,reason}),auditKey=reviewAuditKey(actorId,key),replay=await reviewReplay(tx,{actorId,storeId,productId,reviewVersionId,decision,key,fingerprint});if(replay)return{product:replay,replayed:true};if(first(await tx.query<Row>("select id from platform_admin_audit_events where source_event_key=$1",[auditKey])))throw productGovernanceError("商品审核审计键已被其他记录占用",409,"PRODUCT_REVIEW_AUDIT_CONFLICT");const reviewed=await reviewOneCore(tx,actorId,productId,reviewVersionId,decision,reason);await rememberMutation(tx,{actorId,storeId,action:"review",key,fingerprint,productId,response:reviewed});await appendPlatformReviewAudit(tx,{actorId,decision,productId,reviewVersionId,reason,key:auditKey,fingerprint,metadata:{product_review_receipt_key:key}});return{product:reviewed,replayed:false};}
