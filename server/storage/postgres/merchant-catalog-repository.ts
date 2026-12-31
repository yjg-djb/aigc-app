import { ensureAiCreditAccount } from "./ai-credit-account.ts";
import { lockIdentityProfile } from "./identity-profile-sync.ts";
import { storeAccountPredicate } from "./management-store-scope.ts";
import { authorizeStoreApplicant } from "./management-account-repository.ts";
import { synchronizeIdentityRole } from "./identity-role-sync.ts";
import { createHash } from "node:crypto";
import { expandCanonicalCraftTokens } from "../../context/manufacturing-process-canonical.ts";

import {
  assertCatalogTaskExecutionSupported,
  assertCatalogTaskWriteSupported,
  catalogTaskFingerprint,
  catalogTaskRollbackFingerprint,
  encodeCatalogTaskCursor,
  encodeCatalogTaskItemCursor,
  encodeStoreGovernanceHistoryCursor,
  encodeStoreGovernanceQueueCursor,
  evaluateManufacturingBinding,
  merchantCatalogError,
  qualificationState,
  requireMerchantUuid,
  type CatalogTaskInput,
  type CatalogTaskItemSummary,
  type CatalogTaskSummary,
  type ManagedProduct,
  type ManufacturingProfile,
  type MerchantCatalogRepository,
  type MerchantStore,
  type ProductTemplate,
  type ProductTemplateContext,
  type StoreGovernanceEvent,
  type StoreGovernanceHistoryItem,
  type StoreGovernanceQueueItem,
} from "../../context/merchant-catalog.ts";
import type { IdentityPrincipal } from "../../context/account.ts";
import type { Database,QueryExecutor } from "../../core/database.ts";

type JsonObject = Record<string,unknown>;

function rows<T extends object>(result: { readonly rows: readonly T[] }): readonly T[] { return result.rows; }
function first<T extends object>(result: { readonly rows: readonly T[] }): T | null { return result.rows[0] ?? null; }
function number(value: unknown): number { return Number(value ?? 0); }
function object(value: unknown): JsonObject { return value && typeof value==="object" && !Array.isArray(value) ? value as JsonObject : {}; }
function list(value: unknown): string[] { return Array.isArray(value) ? value.map(String) : []; }
function timestamp(value: unknown): string { return value instanceof Date ? value.toISOString() : new Date(String(value)).toISOString(); }
function optionalTimestamp(value: unknown): string | null { return value ? timestamp(value) : null; }

function store(row: JsonObject): MerchantStore {
  const application = object(row.application);
  const rawRet = application.return_address;
  const return_address = rawRet && typeof rawRet === "object" && !Array.isArray(rawRet)
    ? {
        recipient: String((rawRet as JsonObject).recipient ?? ""),
        phone: String((rawRet as JsonObject).phone ?? ""),
        province: String((rawRet as JsonObject).province ?? ""),
        city: String((rawRet as JsonObject).city ?? ""),
        district: String((rawRet as JsonObject).district ?? ""),
        detail: String((rawRet as JsonObject).detail ?? ""),
      }
    : null;
  return {
    ...(typeof row.review_revision === "string" ? { review_revision: row.review_revision } : {}),
    id:String(row.id),owner_id:row.owner_id ? String(row.owner_id) : null,name:String(row.name),slug:String(row.slug),
    store_type:row.store_type as MerchantStore["store_type"],logo_url:row.logo_url ? String(row.logo_url) : null,
    description:row.description ? String(row.description) : null,status:row.status as MerchantStore["status"],
    application,return_address,rejection_reason:row.rejection_reason ? String(row.rejection_reason) : null,
    suspension_reason:row.suspension_reason ? String(row.suspension_reason) : null,
    submitted_at:optionalTimestamp(row.submitted_at),reviewed_at:optionalTimestamp(row.reviewed_at),
    reviewed_by:row.reviewed_by ? String(row.reviewed_by) : null,qualification_type:row.qualification_type ? String(row.qualification_type) : null,
    qualification_number:row.qualification_number ? String(row.qualification_number) : null,
    qualification_expires_at:optionalTimestamp(row.qualification_expires_at),
    qualification_verified_at:optionalTimestamp(row.qualification_verified_at),
    qualification_updated_by:row.qualification_updated_by ? String(row.qualification_updated_by) : null,
    created_at:timestamp(row.created_at),updated_at:timestamp(row.updated_at),
  };
}

function profile(row: JsonObject): ManufacturingProfile {
  return {
    id:String(row.id),store_id:String(row.store_id),equipment:list(row.equipment),materials:list(row.materials),
    process:list(row.process),limitations:list(row.limitations),quality_checks:list(row.quality_checks),
    status:row.status as ManufacturingProfile["status"],version:number(row.version),created_at:timestamp(row.created_at),updated_at:timestamp(row.updated_at),
  };
}

function template(row: JsonObject): ProductTemplate {
  const rules=object(row.manufacturing_rules);
  return {
    id:String(row.id),store_id:String(row.store_id),product_id:String(row.product_id),template_key:String(row.template_key),
    title:String(row.title),category:String(row.category),base_model:String(row.base_model),
    fixed_attributes:Array.isArray(row.fixed_attributes) ? row.fixed_attributes as ProductTemplate["fixed_attributes"] : [],
    editable_attributes:Array.isArray(row.editable_attributes) ? row.editable_attributes as ProductTemplate["editable_attributes"] : [],
    manufacturing_rules:{
      allowed_processes:list(rules.allowed_processes),
      required_materials:list(rules.required_materials),
      forbidden_changes:list(rules.forbidden_changes),
      quality_checks:list(rules.quality_checks),
      ...(Array.isArray(rules.design_zones) ? { design_zones:rules.design_zones as NonNullable<ProductTemplate["manufacturing_rules"]["design_zones"]> } : {}),
      ...(typeof rules.expose_processes_to_buyer === "boolean" ? { expose_processes_to_buyer:rules.expose_processes_to_buyer } : {}),
      ...(rules.process_display_labels && typeof rules.process_display_labels === "object" && !Array.isArray(rules.process_display_labels)
        ? { process_display_labels:rules.process_display_labels as Readonly<Record<string,string>> } : {}),
    },
    status:row.status as ProductTemplate["status"],version:number(row.version),created_at:timestamp(row.created_at),updated_at:timestamp(row.updated_at),
  };
}

function governanceHistoryItem(row: JsonObject): StoreGovernanceHistoryItem {
  return {
    id:String(row.id),store_id:String(row.store_id),action:row.action as StoreGovernanceEvent["action"],
    from_status:row.from_status as StoreGovernanceEvent["from_status"],to_status:row.to_status as StoreGovernanceEvent["to_status"],
    reason:String(row.reason ?? ""),created_at:timestamp(row.created_at),
  };
}

function taskSummary(row:JsonObject):CatalogTaskSummary {
  return{id:String(row.id),deployment_scope:row.deployment_scope as CatalogTaskSummary["deployment_scope"],task_type:row.task_type as CatalogTaskSummary["task_type"],status:row.status as CatalogTaskSummary["status"],item_count:number(row.item_count),success_count:number(row.success_count),failure_count:number(row.failure_count),created_at:timestamp(row.created_at),updated_at:timestamp(row.updated_at)};
}

function taskItemSummary(row:JsonObject):CatalogTaskItemSummary {
  return{id:String(row.id),source_row:row.source_row==null?null:number(row.source_row),target_type:row.target_type as CatalogTaskItemSummary["target_type"],target_id:row.target_id?String(row.target_id):null,status:row.status as CatalogTaskItemSummary["status"],error_code:row.error_code?String(row.error_code):null,error_message:row.error_message?String(row.error_message):null,created_at:timestamp(row.created_at),updated_at:timestamp(row.updated_at)};
}

function governanceQueueItem(row:JsonObject):StoreGovernanceQueueItem {
  return{id:String(row.id),name:String(row.name),store_type:row.store_type as StoreGovernanceQueueItem["store_type"],logo_url:row.logo_url?String(row.logo_url):null,description:row.description?String(row.description):null,status:row.status as StoreGovernanceQueueItem["status"],application_entity_name:row.application_entity_name?String(row.application_entity_name):null,submitted_at:optionalTimestamp(row.submitted_at),qualification_type:row.qualification_type?String(row.qualification_type):null,qualification_expires_at:optionalTimestamp(row.qualification_expires_at),qualification_state:row.qualification_state as StoreGovernanceQueueItem["qualification_state"],updated_at:timestamp(row.updated_at),...(row.active_products==null?{}:{active_products:Number(row.active_products)}),...(row.pending_renewal_count==null?{}:{pending_renewal_count:Number(row.pending_renewal_count)})};
}

async function managedProduct(executor: QueryExecutor,storeId: string,productId: string): Promise<ManagedProduct | null> {
  const row=first(await executor.query<JsonObject>(`
    select p.id,p.store_id,p.name,p.category,p.category_id,p.status,p.customizable,
      coalesce(jsonb_agg(jsonb_build_object('manufacturing_spec',v.manufacturing_spec)) filter (where v.id is not null),'[]'::jsonb) variants
    from products p left join product_variants v on v.product_id=p.id
    where p.id=$1::uuid and p.store_id=$2::uuid group by p.id
  `,[productId,storeId]));
  return row ? {
    id:String(row.id),store_id:String(row.store_id),name:String(row.name),category:String(row.category),category_id:row.category_id ? String(row.category_id) : null,
    status:String(row.status),customizable:Boolean(row.customizable),variants:Array.isArray(row.variants) ? row.variants as ManagedProduct["variants"] : [],
  } : null;
}

async function templateContext(executor: QueryExecutor,storeId: string,productId: string): Promise<ProductTemplateContext | null> {
  const product=await managedProduct(executor,storeId,productId);
  if (!product) return null;
  const profileRow=first(await executor.query<JsonObject>("select * from manufacturing_profiles where store_id=$1::uuid",[storeId]));
  const templateRow=first(await executor.query<JsonObject>("select * from product_templates where store_id=$1::uuid and product_id=$2::uuid",[storeId,productId]));
  const manufacturingProfile=profileRow ? profile(profileRow) : null;
  const productTemplate=templateRow ? template(templateRow) : null;
  return { product,template:productTemplate,manufacturingProfile,manufacturingBinding:evaluateManufacturingBinding(product,manufacturingProfile,productTemplate) };
}

async function ensureActor(executor: QueryExecutor,principal: IdentityPrincipal): Promise<void> {
  await lockIdentityProfile(executor,principal);
  await executor.query(`
    insert into profiles(id,identity_issuer,identity_subject,email,display_name,avatar_url)
    values($1::uuid,$2,$3,$4,$5,$6)
    on conflict(id) do update set identity_issuer=excluded.identity_issuer,identity_subject=excluded.identity_subject,
      email=excluded.email,avatar_url=coalesce(excluded.avatar_url,profiles.avatar_url),updated_at=now()
  `,[principal.accountId,principal.issuer,principal.subject,principal.email,principal.displayName,principal.avatarUrl]);
  await synchronizeIdentityRole(executor,principal.accountId,principal.role);
  await ensureAiCreditAccount(executor,principal.accountId);
}

function slug(name: string,accountId: string): string {
  const prefix=name.toLowerCase().replace(/[^a-z0-9]+/gu,"-").replace(/^-|-$/gu,"").slice(0,30) || "store";
  return `${prefix}-${createHash("sha256").update(accountId).digest("hex").slice(0,10)}`;
}

function sourceFingerprint(value: unknown): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }
function governancePermission(action: StoreGovernanceEvent["action"]): "platform.merchant.review" | "platform.merchant.govern" {
  return action==="approve" || action==="reject" ? "platform.merchant.review" : "platform.merchant.govern";
}
function governanceAuditMetadata(event: JsonObject,idempotencyKey: string): JsonObject {
  const metadata=object(event.metadata),after=object(metadata.after);
  return {
    request_fingerprint:String(event.request_fingerprint),store_governance_event_id:String(event.id),idempotency_key:idempotencyKey,
    ...(event.action==="qualification_update" ? { qualification_type:after.type ?? null,qualification_expires_at:after.expires_at ?? null } : {}),
  };
}
async function writeGovernanceAudit(executor: QueryExecutor,event: JsonObject,idempotencyKey: string): Promise<void> {
  const action=event.action as StoreGovernanceEvent["action"],metadata=governanceAuditMetadata(event,idempotencyKey);
  await executor.query(`insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
    values($1::uuid,$2,$3,'merchant_store',$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::timestamptz)`,[
    event.actor_id,governancePermission(action),`merchant_store.${action}`,String(event.store_id),`merchant-store-audit:${String(event.id)}`,String(event.reason ?? ""),
    JSON.stringify({ store_status:String(event.from_status) }),JSON.stringify({ store_status:String(event.to_status) }),JSON.stringify(metadata),event.created_at,
  ]);
}

async function replayGovernance(executor: QueryExecutor,sourceEventKey: string,fingerprint: string,idempotencyKey: string) {
  const event=first(await executor.query<JsonObject>("select * from store_governance_events where source_event_key=$1",[sourceEventKey]));
  if (!event) return null;
  if (String(event.request_fingerprint)!==fingerprint) throw merchantCatalogError("幂等键已用于其他治理操作",409,"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT");
  const action=event.action as StoreGovernanceEvent["action"],metadata=governanceAuditMetadata(event,idempotencyKey);
  const audit=first(await executor.query<JsonObject>(`select id from platform_admin_audit_events where source_event_key=$1 and actor_id=$2::uuid and permission=$3
    and action=$4 and resource_type='merchant_store' and resource_id=$5 and before_state->>'store_status'=$6 and after_state->>'store_status'=$7
    and metadata->>'store_governance_event_id'=$8 and metadata->>'request_fingerprint'=$9 and metadata->>'idempotency_key'=$10
    and coalesce(metadata->>'qualification_type','')=coalesce($11,'') and coalesce(metadata->>'qualification_expires_at','')=coalesce($12,'')`,[
    `merchant-store-audit:${String(event.id)}`,event.actor_id,governancePermission(action),`merchant_store.${action}`,String(event.store_id),String(event.from_status),String(event.to_status),String(event.id),fingerprint,idempotencyKey,metadata.qualification_type ?? null,metadata.qualification_expires_at ?? null,
  ]));
  if (!audit) throw merchantCatalogError("店铺治理审计证据缺失或不一致",409,"STORE_GOVERNANCE_AUDIT_INVALID");
  const row=first(await executor.query<JsonObject>("select * from stores where id=$1::uuid",[event.store_id]));
  return row ? { item:store(row),idempotencyKey,replayed:true } : null;
}

function price(value: unknown,label: string): number {
  const parsed=Number(value);
  if (!Number.isFinite(parsed) || parsed<0 || parsed>99_999_999) throw merchantCatalogError(`${label}无效`,400,"CATALOG_TASK_VALUE_INVALID");
  return Math.round(parsed*100)/100;
}

function integer(value: unknown,label: string): number {
  const parsed=Number(value);
  if (!Number.isInteger(parsed) || parsed<0 || parsed>1_000_000) throw merchantCatalogError(`${label}无效`,400,"CATALOG_TASK_VALUE_INVALID");
  return parsed;
}

function importText(value:unknown,label:string,min:number,max:number):string {
  const normalized=String(value??"").trim();if(normalized.length<min||normalized.length>max)throw merchantCatalogError(`${label}长度必须为 ${min}-${max} 个字符`,400,"PRODUCT_IMPORT_ROW_INVALID");return normalized;
}

async function productImportPreflight(executor:QueryExecutor,input:CatalogTaskInput) {
  if(input.task_type!=="product_import")throw merchantCatalogError("商品导入任务类型无效",400,"PRODUCT_IMPORT_TASK_INVALID");
  const ids:string[]=[],names:string[]=[];
  for(const item of input.items){const payload=object(item.payload);if(payload.category_id){try{ids.push(requireMerchantUuid(payload.category_id,"平台分类"));}catch{/* row error is collected below */}}else{const name=String(payload.category??"").trim();if(name)names.push(name);}}
  const categoryRows=rows(await executor.query<JsonObject>(`select id,name from product_categories where status='active' and allows_products=true and (id=any($1::uuid[]) or name=any($2::text[])) order by name,id`,[[...new Set(ids)],[...new Set(names)]]));
  const byId=new Map(categoryRows.map(row=>[String(row.id),row]));const byName=new Map<string,JsonObject[]>();
  for(const row of categoryRows){const name=String(row.name),current=byName.get(name)||[];current.push(row);byName.set(name,current);}
  const items:CatalogTaskInput["items"][number][]=[],errors:Array<{source_row:number;code:string;message:string}>=[];
  input.items.forEach((item,index)=>{
    const sourceRow=item.source_row??index+1;
    try{
      const payload=object(item.payload),name=importText(payload.name,`第 ${sourceRow} 行商品名称`,2,120),rawStatus=String(payload.status??"draft"),status=rawStatus==="pending_review"?"pending_review":rawStatus==="draft"?"draft":null;
      if(!status)throw merchantCatalogError(`第 ${sourceRow} 行商品状态仅支持 draft 或 pending_review`,400,"PRODUCT_IMPORT_ROW_INVALID");
      let category:JsonObject|undefined;
      if(payload.category_id){const id=requireMerchantUuid(payload.category_id,"平台分类");category=byId.get(id);if(!category)throw merchantCatalogError(`第 ${sourceRow} 行平台分类已停用或不允许商品`,409,"PRODUCT_IMPORT_CATEGORY_NOT_ACTIVE");}
      else{const categoryName=importText(payload.category,`第 ${sourceRow} 行商品分类`,1,120),matches=byName.get(categoryName)||[];if(matches.length>1)throw merchantCatalogError(`第 ${sourceRow} 行分类名称不唯一，请提供 category_id`,409,"PRODUCT_IMPORT_CATEGORY_AMBIGUOUS");category=matches[0];if(!category)throw merchantCatalogError(`第 ${sourceRow} 行平台分类不存在、已停用或不允许商品`,409,"PRODUCT_IMPORT_CATEGORY_NOT_ACTIVE");}
      const basePrice=price(payload.base_price,`第 ${sourceRow} 行价格`),description=String(payload.description??"").trim(),coverUrl=String(payload.cover_url??"").trim(),sku=String(payload.sku??"").trim(),resourceType=String(payload.resource_type??"product"),gallery=Array.isArray(payload.gallery)?payload.gallery.map(String):[];
      if(description.length>5000||coverUrl.length>2048||sku.length>80||!["product","template","element"].includes(resourceType)||gallery.length>12||gallery.some(url=>url.length>2048||!/^https:\/\//u.test(url))||coverUrl&&!/^https:\/\//u.test(coverUrl))throw merchantCatalogError(`第 ${sourceRow} 行商品文本、资源类型或图片地址无效`,400,"PRODUCT_IMPORT_ROW_INVALID");
      if(status==="pending_review"&&(basePrice<=0||!description||!coverUrl))throw merchantCatalogError(`第 ${sourceRow} 行待审核商品必须填写有效价格、描述和 HTTPS 主图`,400,"PRODUCT_IMPORT_PUBLISH_INCOMPLETE");
      const metadata=object(payload.metadata),customizationSchema=object(payload.customization_schema);if(JSON.stringify(metadata).length>32768||JSON.stringify(customizationSchema).length>32768)throw merchantCatalogError(`第 ${sourceRow} 行商品扩展数据过大`,400,"PRODUCT_IMPORT_ROW_INVALID");
      const deliveryMin=integer(payload.delivery_min_days??7,`第 ${sourceRow} 行最短交付天数`),deliveryMax=integer(payload.delivery_max_days??14,`第 ${sourceRow} 行最长交付天数`);
      if(deliveryMax<deliveryMin)throw merchantCatalogError(`第 ${sourceRow} 行最长交付天数不能小于最短交付天数`,400,"PRODUCT_IMPORT_ROW_INVALID");
      const normalizedPayload={...payload,sku:sku||null,name,category:String(category.name),category_id:String(category.id),resource_type:resourceType,description:description||null,cover_url:coverUrl||null,gallery,base_price:basePrice,currency:"CNY",customization_schema:customizationSchema,metadata,delivery_min_days:deliveryMin,delivery_max_days:deliveryMax,status};
      items.push({...item,source_row:sourceRow,target_type:"product",target_id:null,payload:normalizedPayload});
    }catch(caught){const error=caught as {code?:unknown;message?:unknown};errors.push({source_row:sourceRow,code:String(error.code||"PRODUCT_IMPORT_ROW_INVALID"),message:String(error.message||`第 ${sourceRow} 行商品无效`)});}
  });
  const normalizedInput:CatalogTaskInput={...input,items};
  return{valid:errors.length===0,checked_at:new Date().toISOString(),task_type:"product_import" as const,deployment_scope:input.deployment_scope,item_count:input.items.length,fingerprint:errors.length?null:catalogTaskFingerprint(normalizedInput),items,errors};
}

async function executeTaskItem(executor: QueryExecutor,storeId: string,taskId: string,input: CatalogTaskInput,index: number): Promise<JsonObject> {
  assertCatalogTaskExecutionSupported(input);
  const item=input.items[index];
  if (!item) throw merchantCatalogError("目录任务项不存在");
  const payload=object(item.payload);
  const name=String(payload.name ?? "").trim();
  const category=String(payload.category ?? "").trim();
  if (name.length<2 || name.length>120 || !category || !payload.category_id) throw merchantCatalogError(`第 ${index+1} 行商品名称或平台分类无效`,400,"PRODUCT_IMPORT_ROW_INVALID");
  const basePrice=price(payload.base_price,`第 ${index+1} 行价格`);
  const imported=first(await executor.query<JsonObject>(`
    insert into products(id,store_id,sku,name,category,category_id,resource_type,description,cover_url,gallery,base_price,currency,
      delivery_min_days,delivery_max_days,after_sales_summary,shipping_method,shipping_fee,customizable,customization_schema,status,metadata)
    values(gen_random_uuid(),$1::uuid,$2,$3,$4,$5::uuid,$6,$7,$8,$9::jsonb,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,$20::jsonb)
    returning *,to_char(updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') snapshot_updated_at
  `,[storeId,payload.sku ?? null,name,category,payload.category_id ?? null,
    ["product","template","element"].includes(String(payload.resource_type)) ? payload.resource_type : "product",
    payload.description ?? null,payload.cover_url ?? null,JSON.stringify(Array.isArray(payload.gallery)?payload.gallery:[]),basePrice,
    String(payload.currency ?? "CNY"),integer(payload.delivery_min_days ?? 7,"最短交付天数"),integer(payload.delivery_max_days ?? 14,"最长交付天数"),
    String(payload.after_sales_summary ?? "质量问题可申请售后复核"),String(payload.shipping_method ?? "标准可追踪配送"),price(payload.shipping_fee ?? 0,"运费"),
    payload.customizable!==false,JSON.stringify(object(payload.customization_schema)),payload.status==="pending_review" ? "pending_review" : "draft",JSON.stringify(object(payload.metadata))]));
  if (!imported) throw merchantCatalogError("商品导入失败",500,"PRODUCT_IMPORT_FAILED");
  const targetId=String(imported.id),snapshotUpdatedAt=String(imported.snapshot_updated_at??"");
  if(!snapshotUpdatedAt)throw merchantCatalogError("商品导入权威时间戳缺失",500,"PRODUCT_IMPORT_EVIDENCE_INVALID");
  const {snapshot_updated_at:_snapshotMarker,...importedState}=imported;void _snapshotMarker;
  const afterState:JsonObject={...importedState,updated_at:snapshotUpdatedAt};
  await executor.query(`
    insert into merchant_catalog_task_items(task_id,source_row,target_type,target_id,payload,before_state,after_state,status,attempt_count)
    values($1::uuid,$2,$3,$4::uuid,$5::jsonb,$6::jsonb,$7::jsonb,'succeeded',1)
  `,[taskId,item.source_row,"product",targetId,JSON.stringify(payload),null,JSON.stringify(afterState)]);
  return afterState;
}

export function createPostgresMerchantCatalogRepository(database: Database, independentAccounts = false): MerchantCatalogRepository {
  return {
    ensurePrincipal(principal) { return database.run(tx=>ensureActor(tx,principal)); },
    async findOwnedStore(accountId, managed = true) {
      const row=first(await database.query<JsonObject>(`select * from stores where ${storeAccountPredicate(independentAccounts && managed,"stores.id","stores.owner_id","$1::uuid")} order by created_at desc limit 1`,[accountId]));
      return row ? store(row) : null;
    },
    submitStoreApplication(accountId,input) {
      return database.run(async tx=>{
        const existing=first(await tx.query<JsonObject>("select * from stores where owner_id=$1::uuid for update",[accountId]));
        if (existing?.status==="active") throw merchantCatalogError("当前账号已经开通店铺",409,"STORE_ALREADY_ACTIVE");
        if (existing?.status==="pending") throw merchantCatalogError("店铺申请正在审核中，请勿重复提交",409,"STORE_APPLICATION_PENDING");
        if (existing?.status==="disabled") throw merchantCatalogError("该店铺已被停用，请联系平台客服处理",403,"STORE_DISABLED");
        if (input.application.license_file_id) {
          const hasTrustFiles = Boolean(first(await tx.query<{ ok: boolean }>("select to_regclass('public.trust_private_files') is not null as ok"))?.ok);
          if (hasTrustFiles) {
            const ownedLicense = first(await tx.query("select 1 from public.trust_private_files where id=$1::uuid and owner_id=$2::uuid and purpose='business_license'", [input.application.license_file_id, accountId]));
            if (!ownedLicense) throw merchantCatalogError("所选营业执照文件不存在或无权使用，请重新上传", 404, "TRUST_FILE_NOT_FOUND");
          }
        }
        const values=[input.name,input.store_type,input.logo_url,input.description,JSON.stringify(input.application),accountId];
        const row=existing
          ? first(await tx.query<JsonObject>(`update stores set name=$1,store_type=$2,logo_url=$3,description=$4,application=$5::jsonb,status='pending',rejection_reason=null,submitted_at=now(),updated_at=now() where owner_id=$6::uuid returning *`,values))
          : first(await tx.query<JsonObject>(`insert into stores(id,owner_id,name,slug,store_type,logo_url,description,status,application,submitted_at) values(gen_random_uuid(),$6::uuid,$1,$7,$2,$3,$4,'pending',$5::jsonb,now()) returning *`,[...values,slug(input.name,accountId)]));
        if (!row) throw merchantCatalogError("店铺申请保存失败",500,"STORE_APPLICATION_FAILED");
        return store(row);
      });
    },
    async listStoreApplications(actorId,query) {
      const pendingRenewalExpr=`case when to_regclass('public.store_qualification_renewals') is not null and has_table_privilege('public.store_qualification_renewals','SELECT') then coalesce((xpath('/row/cnt/text()',query_to_xml(format('select count(*)::int as cnt from public.store_qualification_renewals where store_id=%L and status=''pending''',s.id),false,true,'')))[1]::text::integer,0) else 0 end`;
      const sortColumn=query.qualification&&query.qualification!=="missing"&&query.qualification!=="renewal_pending"?"s.qualification_expires_at":"s.updated_at",params:unknown[]=[query.status,query.qualification,query.cursor?.asOf??null],where=["s.status=$1",`($2::text is null or ($2='missing' and s.qualification_expires_at is null) or ($2='expired' and s.qualification_expires_at<=clock.as_of) or ($2='expiring' and s.qualification_expires_at>clock.as_of and s.qualification_expires_at<=clock.as_of+interval '30 days') or ($2='current' and s.qualification_expires_at>clock.as_of+interval '30 days') or ($2='renewal_pending' and (${pendingRenewalExpr})>0))`];
      if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(${sortColumn},s.id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);
      const result=await database.query<JsonObject>(`with clock as(select coalesce($3::timestamptz,statement_timestamp()) as as_of)
        select s.id,s.name,s.store_type,s.logo_url,s.description,s.status,s.application->>'entity_name' application_entity_name,s.submitted_at,
          s.qualification_type,s.qualification_expires_at,s.updated_at,(select count(*) from products p where p.store_id=s.id and p.status='active')::integer active_products,
          (${pendingRenewalExpr})::integer pending_renewal_count,
          case when s.qualification_expires_at is null then 'missing' when s.qualification_expires_at<=clock.as_of then 'expired' when s.qualification_expires_at<=clock.as_of+interval '30 days' then 'expiring' else 'current' end qualification_state,
          to_char(${sortColumn} at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at,
          to_char(clock.as_of at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_as_of
        from stores s cross join clock where ${where.join(" and ")} order by ${sortColumn} desc,s.id desc limit $${params.length}`,params);
      const page=rows(result).slice(0,query.limit),last=page.at(-1);return{items:page.map(governanceQueueItem),nextCursor:result.rows.length>query.limit&&last?encodeStoreGovernanceQueueCursor(last.cursor_at,last.id,last.cursor_as_of,actorId,query.status,query.qualification):null};
    },
    async findStore(storeId) { const row=first(await database.query<JsonObject>("select s.*,encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex') review_revision from stores s where id=$1::uuid",[storeId]));return row ? store(row) : null; },
    async listStoreHistory(actorId,storeId,query) { const params:unknown[]=[storeId],where=["store_id=$1::uuid"];if(query.cursor){params.push(query.cursor.at,query.cursor.id);where.push(`(created_at,id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`);}params.push(query.limit+1);const result=await database.query<JsonObject>(`select id,store_id,action,from_status,to_status,reason,created_at,to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_at from store_governance_events where ${where.join(" and ")} order by created_at desc,id desc limit $${params.length}`,params),page=rows(result).slice(0,query.limit),last=page.at(-1);return{items:page.map(governanceHistoryItem),nextCursor:result.rows.length>query.limit&&last?encodeStoreGovernanceHistoryCursor(last.cursor_at,last.id,actorId,storeId):null}; },
    updateStoreQualification(input) {
      return database.run(async tx=>{
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [input.sourceEventKey]);
        const fingerprint=sourceFingerprint(input);
        const replay=await replayGovernance(tx,input.sourceEventKey,fingerprint,input.idempotencyKey);if (replay) return replay;
        const currentRow=first(await tx.query<JsonObject>("select * from stores where id=$1::uuid for update",[input.storeId]));
        if (!currentRow) throw merchantCatalogError("店铺不存在",404,"STORE_NOT_FOUND");
        if (input.expectedRevision !== undefined && !(await tx.query("select id from stores s where id=$1::uuid and encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex')=$2", [input.storeId,input.expectedRevision])).rows.length) throw merchantCatalogError("店铺资料已变化，请重新打开详情，核对后再操作。",409,"STORE_GOVERNANCE_REVISION_CONFLICT");
        const current=store(currentRow);
        const updatedRow=first(await tx.query<JsonObject>(`
          update stores set qualification_type=$2,qualification_number=$3,qualification_expires_at=$4::timestamptz,
            qualification_verified_at=now(),qualification_updated_by=$5::uuid,updated_at=now() where id=$1::uuid returning *
        `,[input.storeId,input.qualificationType,input.qualificationNumber,input.expiresAt,input.actorId]));
        if (!updatedRow) throw merchantCatalogError("店铺资质更新失败",500,"STORE_QUALIFICATION_FAILED");
        const event=first(await tx.query<JsonObject>(`insert into store_governance_events(store_id,actor_id,action,from_status,to_status,reason,source_event_key,request_fingerprint,metadata)
          values($1::uuid,$2::uuid,'qualification_update',$3,$3,$4,$5,$6,$7::jsonb) returning *`,[input.storeId,input.actorId,current.status,input.reason,input.sourceEventKey,fingerprint,JSON.stringify({ before:{ type:current.qualification_type,number:current.qualification_number,expires_at:current.qualification_expires_at },after:{ type:input.qualificationType,number:input.qualificationNumber,expires_at:input.expiresAt } })]));
        if (!event) throw merchantCatalogError("店铺资质审计事件写入失败",500,"STORE_GOVERNANCE_EVENT_FAILED");
        await writeGovernanceAudit(tx,event,input.idempotencyKey);
        return { item:store(updatedRow),idempotencyKey:input.idempotencyKey,replayed:false };
      });
    },
    transitionStore(input, allowManagementBinding = false) {
      return database.run(async tx=>{
        await tx.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [input.sourceEventKey]);
        const fingerprint=sourceFingerprint(input);
        const replay=await replayGovernance(tx,input.sourceEventKey,fingerprint,input.idempotencyKey);if (replay) return replay;
        const currentRow=first(await tx.query<JsonObject>("select * from stores where id=$1::uuid for update",[input.storeId]));
        if (!currentRow) throw merchantCatalogError("店铺申请不存在",404,"STORE_NOT_FOUND");
        const current=store(currentRow);
        const expected={ approve:"pending",reject:"pending",disable:"active",restore:"disabled" }[input.decision];
        if (input.expectedRevision !== undefined && !(await tx.query("select id from stores s where id=$1::uuid and encode(sha256(convert_to(to_jsonb(s)::text,'UTF8')),'hex')=$2", [input.storeId,input.expectedRevision])).rows.length) throw merchantCatalogError("店铺资料已变化，请重新打开详情，核对后再操作。",409,"STORE_GOVERNANCE_REVISION_CONFLICT");
        if (current.status!==expected) throw merchantCatalogError("店铺状态已变化，请刷新后重试",409,"STORE_GOVERNANCE_STATE_CONFLICT");
        if (["approve","restore"].includes(input.decision) && !["current","expiring"].includes(qualificationState(current))) throw merchantCatalogError("请先补全有效商家资质，再通过审核或恢复营业",409,"STORE_QUALIFICATION_REQUIRED");
        // Compare in PostgreSQL to preserve microseconds, while holding the application row lock.
        // Preserve audited qualification evidence, but never use it to approve a later application.
        if (input.decision === "approve" && (await tx.query("select id from stores where id=$1::uuid and qualification_verified_at < submitted_at", [input.storeId])).rows.length) throw merchantCatalogError("申请资料已重新提交，请重新核验商家资质后再审核。",409,"STORE_QUALIFICATION_REQUIRED");
        const next=input.decision==="approve" || input.decision==="restore" ? "active" : input.decision==="disable" ? "disabled" : "rejected";
        const updatedRow=first(await tx.query<JsonObject>(`
          update stores set status=$2,rejection_reason=case when $3='reject' then $4 else null end,
            suspension_reason=case when $3='disable' then $4 else null end,suspended_at=case when $3='disable' then now() else suspended_at end,
            restored_at=case when $3='restore' then now() else restored_at end,reviewed_at=case when $3 in ('approve','reject') then now() else reviewed_at end,
            reviewed_by=$5::uuid,updated_at=now() where id=$1::uuid returning *
        `,[input.storeId,next,input.decision,input.reason,input.actorId]));
        if (!updatedRow) throw merchantCatalogError("店铺治理操作失败",500,"STORE_GOVERNANCE_FAILED");
        if (input.decision === "approve" && current.owner_id) {
          const licenseFileId = typeof current.application?.license_file_id === "string" ? current.application.license_file_id.trim() : "";
          if (/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(licenseFileId)) {
            const hasTrustFiles = Boolean(first(await tx.query<{ ok: boolean }>("select to_regclass('public.trust_private_files') is not null as ok"))?.ok);
            if (hasTrustFiles) {
              await tx.query(
                "update public.trust_private_files set store_id=$2::uuid where id=$1::uuid and owner_id=$3::uuid and purpose='business_license' and store_id is null",
                [licenseFileId, input.storeId, current.owner_id],
              );
            }
          }
        }
        if (independentAccounts && input.decision === "approve") await authorizeStoreApplicant(tx, input.storeId, current.owner_id, input.actorId, allowManagementBinding, input.sourceEventKey);
        const event=first(await tx.query<JsonObject>(`insert into store_governance_events(store_id,actor_id,action,from_status,to_status,reason,source_event_key,request_fingerprint)
          values($1::uuid,$2::uuid,$3,$4,$5,$6,$7,$8) returning *`,[input.storeId,input.actorId,input.decision,current.status,next,input.reason,input.sourceEventKey,fingerprint]));
        if (!event) throw merchantCatalogError("店铺治理审计事件写入失败",500,"STORE_GOVERNANCE_EVENT_FAILED");
        await writeGovernanceAudit(tx,event,input.idempotencyKey);
        return { item:store(updatedRow),idempotencyKey:input.idempotencyKey,replayed:false };
      });
    },
    async updateStoreProfile(storeId,ownerId,patch) {
      const hasRet = patch.return_address !== undefined;
      const row=first(await database.query<JsonObject>(
        `update stores
         set name=$3,description=$4,logo_url=$5,
             application=case
               when not $6::boolean then application
               when $7::jsonb is null then coalesce(application,'{}'::jsonb) - 'return_address'
               else jsonb_set(coalesce(application,'{}'::jsonb),'{return_address}',$7::jsonb,true)
             end,
             profile_version=profile_version+1,updated_at=now()
         where id=$1::uuid and ${storeAccountPredicate(independentAccounts,"stores.id","stores.owner_id","$2::uuid")} and status='active'
         returning *`,
        [storeId,ownerId,patch.name,patch.description,patch.logo_url,hasRet,hasRet && patch.return_address ? JSON.stringify(patch.return_address) : null],
      ));
      if (!row) throw merchantCatalogError("店铺状态已变化，请刷新后重试",409,"STORE_PROFILE_CONFLICT");
      return store(row);
    },
    async getManufacturingProfile(storeId) { const row=first(await database.query<JsonObject>("select * from manufacturing_profiles where store_id=$1::uuid",[storeId]));return row ? profile(row) : null; },
    saveManufacturingProfile(storeId,input) {
      return database.run(async tx=>{
        const row=first(await tx.query<JsonObject>(`
          insert into manufacturing_profiles(store_id,equipment,materials,process,limitations,quality_checks,status)
          values($1::uuid,$2::jsonb,$3::jsonb,$4::jsonb,$5::jsonb,$6::jsonb,$7)
          on conflict(store_id) do update set equipment=excluded.equipment,materials=excluded.materials,process=excluded.process,
            limitations=excluded.limitations,quality_checks=excluded.quality_checks,status=excluded.status,version=manufacturing_profiles.version+1,updated_at=now()
          returning *
        `,[storeId,JSON.stringify(input.equipment),JSON.stringify(input.materials),JSON.stringify(input.process),JSON.stringify(input.limitations),JSON.stringify(input.quality_checks),input.status]));
        if (!row) throw merchantCatalogError("制造档案保存失败",500,"MANUFACTURING_PROFILE_FAILED");
        const changed=await tx.query(`update product_templates set status='draft',version=version+1,updated_at=now()
          where store_id=$1::uuid and status='active' and (
            exists(select 1 from jsonb_array_elements_text(manufacturing_rules->'allowed_processes') p where not ($2::jsonb ? lower(regexp_replace(btrim(p), '\\s+', '', 'g'))))
            or exists(select 1 from jsonb_array_elements_text(manufacturing_rules->'required_materials') m where not ($3::jsonb ? m))
          )`,[storeId,JSON.stringify(expandCanonicalCraftTokens(input.process)),JSON.stringify(input.materials.reduce<JsonObject>((all,item)=>({ ...all,[item]:true }),{}))]);
        return { profile:profile(row),templatesDeactivated:changed.rowCount };
      });
    },
    getProductTemplateContext(storeId,productId) { return templateContext(database,storeId,productId); },
    saveProductTemplate(storeId,productId,input) {
      return database.run(async tx=>{
        const product=await managedProduct(tx,storeId,productId);
        if (!product) throw merchantCatalogError("商品不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND");
        const row=first(await tx.query<JsonObject>(`
          insert into product_templates(store_id,product_id,template_key,title,category,base_model,fixed_attributes,editable_attributes,manufacturing_rules,status)
          values($1::uuid,$2::uuid,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10)
          on conflict(store_id,product_id) do update set title=excluded.title,base_model=excluded.base_model,
            fixed_attributes=excluded.fixed_attributes,editable_attributes=excluded.editable_attributes,
            -- A save that does not carry design_zones keeps the stored zones (the console may not edit them yet).
            manufacturing_rules=case when excluded.manufacturing_rules ? 'design_zones' or not (product_templates.manufacturing_rules ? 'design_zones')
              then excluded.manufacturing_rules
              else excluded.manufacturing_rules||jsonb_build_object('design_zones',product_templates.manufacturing_rules->'design_zones') end,
            status=excluded.status,version=product_templates.version+1,updated_at=now() returning *
        `,[storeId,productId,`merchant-product:${productId}`,input.title,product.category,input.base_model,JSON.stringify(input.fixed_attributes),JSON.stringify(input.editable_attributes),JSON.stringify(input.manufacturing_rules),input.status]));
        if (!row) throw merchantCatalogError("商品模板保存失败",500,"PRODUCT_TEMPLATE_FAILED");
        return (await templateContext(tx,storeId,productId)) as ProductTemplateContext;
      });
    },
    async listCatalogTasks(actorId,storeId,query) {
      const params:unknown[]=[storeId];let cursor="";
      if(query.cursor){params.push(query.cursor.at,query.cursor.id);cursor=`and (created_at,id)<($${params.length-1}::timestamptz,$${params.length}::uuid)`;}params.push(query.limit+1);
      const result=rows(await database.query<JsonObject>(`select id,deployment_scope,task_type,status,item_count,success_count,failure_count,created_at,updated_at,to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') cursor_created_at from merchant_catalog_tasks where store_id=$1::uuid ${cursor} order by created_at desc,id desc limit $${params.length}`,params)),page=result.slice(0,query.limit),last=page.at(-1);
      return{items:page.map(taskSummary),nextCursor:result.length>query.limit&&last?encodeCatalogTaskCursor(last.cursor_created_at,last.id,actorId,storeId):null};
    },
    async listCatalogTaskItems(actorId,storeId,taskId,query) {
      const params:unknown[]=[storeId,taskId];let cursor="";
      if(query.cursor){params.push(query.cursor.sourceRow,query.cursor.id);cursor=`and (item.source_row,item.id)>($${params.length-1}::integer,$${params.length}::uuid)`;}params.push(query.limit+1);
      const result=rows(await database.query<JsonObject>(`select item.id,item.source_row,item.target_type,item.target_id,item.status,item.error_code,item.error_message,item.created_at,item.updated_at from merchant_catalog_task_items item join merchant_catalog_tasks task on task.id=item.task_id where task.store_id=$1::uuid and task.id=$2::uuid ${cursor} order by item.source_row,item.id limit $${params.length}`,params));
      if(!result.length){const exists=first(await database.query<JsonObject>("select id from merchant_catalog_tasks where id=$1::uuid and store_id=$2::uuid",[taskId,storeId]));if(!exists)throw merchantCatalogError("目录任务不存在",404,"CATALOG_TASK_NOT_FOUND");}
      const page=result.slice(0,query.limit),last=page.at(-1);return{items:page.map(taskItemSummary),nextCursor:result.length>query.limit&&last&&last.source_row!=null?encodeCatalogTaskItemCursor(last.source_row,last.id,actorId,storeId,taskId):null};
    },
    preflightProductImport(_storeId,input){return database.run(tx=>productImportPreflight(tx,input));},
    async executeCatalogTask(storeId,actorId,input) {
      assertCatalogTaskExecutionSupported(input);
      return database.run(async tx=>{
        const existing=first(await tx.query<JsonObject>("select * from merchant_catalog_tasks where store_id=$1::uuid and idempotency_key=$2::uuid for update",[storeId,input.idempotency_key]));
        const requestFingerprint=catalogTaskFingerprint(input);if(existing&&String(existing.request_fingerprint)===requestFingerprint)return{task:taskSummary(existing),idempotencyKey:input.idempotency_key,replayed:true};
        const preflight=await productImportPreflight(tx,input);
        if(!preflight.valid)throw merchantCatalogError(preflight.errors[0]?.message||"商品导入预检失败",400,"PRODUCT_IMPORT_PREFLIGHT_FAILED");
        const normalizedInput:CatalogTaskInput={...input,items:preflight.items},fingerprint=catalogTaskFingerprint(normalizedInput);
        if(existing){if(String(existing.request_fingerprint)!==fingerprint)throw merchantCatalogError("幂等键已用于其他目录任务",409,"CATALOG_TASK_IDEMPOTENCY_CONFLICT");return{task:taskSummary(existing),idempotencyKey:input.idempotency_key,replayed:true};}
        const created=first(await tx.query<JsonObject>(`
          insert into merchant_catalog_tasks(store_id,created_by,deployment_scope,task_type,status,idempotency_key,request_fingerprint,item_count,lease_owner,lease_expires_at,attempt_count)
          values($1::uuid,$2::uuid,$3,$4,'running',$5::uuid,$6,$7,$8,now()+interval '2 minutes',1) returning *
        `,[storeId,actorId,input.deployment_scope,input.task_type,input.idempotency_key,fingerprint,input.items.length,`inline:${actorId}`]));
        if (!created) throw merchantCatalogError("目录任务创建失败",500,"CATALOG_TASK_FAILED");
        for (let index=0;index<normalizedInput.items.length;index+=1) await executeTaskItem(tx,storeId,String(created.id),normalizedInput,index);
        const finished=first(await tx.query<JsonObject>(`
          update merchant_catalog_tasks set status='completed',success_count=item_count,failure_count=0,
            result=$2::jsonb,lease_owner=null,lease_expires_at=null,updated_at=now() where id=$1::uuid returning *
        `,[created.id,JSON.stringify({count:normalizedInput.items.length,preview:normalizedInput.deployment_scope==="preview"})]));
        return{task:taskSummary(finished??created),idempotencyKey:input.idempotency_key,replayed:false};
      });
    },
    rollbackCatalogTask(storeId,actorId,taskId,idempotencyKey) {
      return database.run(async tx=>{
        const taskRow=first(await tx.query<JsonObject>("select * from merchant_catalog_tasks where id=$1::uuid and store_id=$2::uuid for update",[taskId,storeId]));
        if (!taskRow) throw merchantCatalogError("目录任务不存在",404,"CATALOG_TASK_NOT_FOUND");
        assertCatalogTaskWriteSupported(taskRow.task_type);
        const fingerprint=catalogTaskRollbackFingerprint(storeId,taskId);
        if(taskRow.status==="rolled_back"){if(String(taskRow.rollback_idempotency_key||"")!==idempotencyKey||String(taskRow.rollback_request_fingerprint||"")!==fingerprint)throw merchantCatalogError("目录任务已回滚，但当前请求没有匹配的可验证回执",409,"CATALOG_TASK_ROLLBACK_RECEIPT_CONFLICT");return{task:taskSummary(taskRow),idempotencyKey,replayed:true};}
        if (taskRow.status!=="completed") throw merchantCatalogError("只有已完成的目录任务可以回滚",409,"CATALOG_TASK_NOT_ROLLBACKABLE");
        const conflicting=first(await tx.query<JsonObject>("select id from merchant_catalog_tasks where store_id=$1::uuid and rollback_idempotency_key=$2::uuid and id<>$3::uuid",[storeId,idempotencyKey,taskId]));if(conflicting)throw merchantCatalogError("回滚幂等键已用于其他目录任务",409,"CATALOG_TASK_ROLLBACK_IDEMPOTENCY_CONFLICT");
        const items=rows(await tx.query<JsonObject>("select * from merchant_catalog_task_items where task_id=$1::uuid and status='succeeded' order by source_row desc,id desc for update",[taskId]));
        for (const item of items) {
          const before=object(item.before_state);const targetId=String(item.target_id);const targetType=String(item.target_type);
          const after=object(item.after_state),expectedUpdatedAt=String(after.updated_at??"");
          if (Object.keys(before).length || targetType!=="product" || !targetId || !expectedUpdatedAt) throw merchantCatalogError("商品导入回滚证据无效，已停止写入",409,"CATALOG_TASK_ROLLBACK_EVIDENCE_INVALID");
          const removed=first(await tx.query<JsonObject>("delete from products where id=$1::uuid and store_id=$2::uuid and updated_at=$3::timestamptz and status in ('draft','pending_review','rejected') returning id",[targetId,storeId,expectedUpdatedAt]));
          if(!removed)throw merchantCatalogError("导入商品已变更、上架或不存在，不能按旧任务删除",409,"CATALOG_TASK_ROLLBACK_TARGET_DRIFT");
          await tx.query("update merchant_catalog_task_items set status='rolled_back',updated_at=now() where id=$1::uuid",[item.id]);
        }
        const finished=first(await tx.query<JsonObject>("update merchant_catalog_tasks set status='rolled_back',rollback_idempotency_key=$2::uuid,rollback_request_fingerprint=$3,rolled_back_by=$4::uuid,rolled_back_at=now(),updated_at=now(),result=jsonb_build_object('count',success_count,'preview',deployment_scope='preview','rolled_back',true) where id=$1::uuid returning *",[taskId,idempotencyKey,fingerprint,actorId]));
        return{task:taskSummary(finished??taskRow),idempotencyKey,replayed:false};
      });
    },
  };
}

export { store as mapManagedStore, profile as mapManufacturingProfile, template as mapProductTemplate, productImportPreflight, taskSummary };
