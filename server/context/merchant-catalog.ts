import { canonicalDesignZoneProcess, designZones, zoneGeometryIssue } from "./design-zones.ts";
import { canonicalCraftKey, declaredPositionOptions } from "./manufacturing-process-canonical.ts";
import { createHash } from "node:crypto";
import { requireTrustUuid, validateUnifiedSocialCreditCode } from "./trust-governance.ts";

import type { IdentityPrincipal } from "./account.ts";

export type StoreStatus = "draft" | "pending" | "active" | "rejected" | "disabled";
export type StoreDecision = "approve" | "reject" | "disable" | "restore";
export type QualificationState = "current" | "expiring" | "expired" | "missing";
export type StoreGovernanceQualificationFilter = QualificationState | "renewal_pending";
export type StoreGovernanceQueueStatus = Exclude<StoreStatus,"draft">;
export interface StoreGovernanceQueueCursor { readonly at:string;readonly id:string;readonly asOf:string }
export interface StoreGovernanceQueueQuery { readonly status:StoreGovernanceQueueStatus;readonly qualification:StoreGovernanceQualificationFilter|null;readonly cursor:StoreGovernanceQueueCursor|null;readonly limit:number }
export interface StoreGovernanceHistoryCursor { readonly at:string;readonly id:string }
export interface StoreGovernanceHistoryQuery { readonly cursor:StoreGovernanceHistoryCursor|null;readonly limit:number }
export type ManufacturingProfileStatus = "draft" | "active";
export type ProductTemplateStatus = "draft" | "active" | "archived";
export type CatalogTaskType = "price_adjust" | "stock_adjust" | "status_change" | "product_import";
export type CatalogTaskWriteType = "product_import";

export interface StoreApplicationInput {
  readonly name: string;
  readonly store_type: "brand" | "creator" | "merchant";
  readonly logo_url: string | null;
  readonly description: string;
  readonly application: {
    readonly entity_type: "individual" | "sole_proprietor" | "company";
    readonly entity_name: string;
    readonly contact_name: string;
    readonly contact_phone: string;
    readonly product_categories: readonly string[];
    readonly agreement_version: string;
    readonly credit_code?: string;
    readonly legal_rep_name?: string;
    readonly license_file_id?: string;
    readonly return_address?: StoreReturnAddress;
  };
}

export interface StoreReturnAddress {
  readonly recipient: string;
  readonly phone: string;
  readonly province: string;
  readonly city: string;
  readonly district: string;
  readonly detail: string;
}

export interface MerchantStore {
  readonly review_revision?: string;
  readonly id: string;
  readonly owner_id: string | null;
  readonly name: string;
  readonly slug: string;
  readonly store_type: "brand" | "creator" | "merchant";
  readonly logo_url: string | null;
  readonly description: string | null;
  readonly status: StoreStatus;
  readonly application: Readonly<Record<string,unknown>>;
  readonly return_address?: StoreReturnAddress | null;
  readonly rejection_reason: string | null;
  readonly suspension_reason: string | null;
  readonly submitted_at: string | null;
  readonly reviewed_at: string | null;
  readonly reviewed_by: string | null;
  readonly qualification_type: string | null;
  readonly qualification_number: string | null;
  readonly qualification_expires_at: string | null;
  readonly qualification_verified_at: string | null;
  readonly qualification_updated_by: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface StoreGovernanceQueueItem {
  readonly id:string;
  readonly name:string;
  readonly store_type:MerchantStore["store_type"];
  readonly logo_url:string|null;
  readonly description:string|null;
  readonly status:StoreGovernanceQueueStatus;
  readonly application_entity_name:string|null;
  readonly submitted_at:string|null;
  readonly qualification_type:string|null;
  readonly qualification_expires_at:string|null;
  readonly qualification_state:QualificationState;
  readonly updated_at:string;
  // Products the store currently has on sale (queue rows only).
  readonly active_products?:number;
  readonly pending_renewal_count?:number;
}

export interface StoreGovernanceQueuePage { readonly items:readonly StoreGovernanceQueueItem[];readonly nextCursor:string|null }

export interface StoreGovernanceEvent {
  readonly id: string;
  readonly store_id: string;
  readonly actor_id: string;
  readonly action: StoreDecision | "qualification_update";
  readonly from_status: StoreStatus;
  readonly to_status: StoreStatus;
  readonly reason: string;
  readonly source_event_key: string;
  readonly metadata: Readonly<Record<string,unknown>>;
  readonly created_at: string;
}

export interface StoreGovernanceHistoryItem {
  readonly id:string;
  readonly store_id:string;
  readonly action:StoreGovernanceEvent["action"];
  readonly from_status:StoreStatus;
  readonly to_status:StoreStatus;
  readonly reason:string;
  readonly created_at:string;
}

export interface StoreGovernanceHistoryPage { readonly items:readonly StoreGovernanceHistoryItem[];readonly nextCursor:string|null }

export interface StoreGovernanceMutation {
  readonly item: MerchantStore;
  readonly idempotencyKey: string;
  readonly replayed: boolean;
}

export interface ManufacturingProfile {
  readonly id: string;
  readonly store_id: string;
  readonly equipment: readonly string[];
  readonly materials: readonly string[];
  readonly process: readonly string[];
  readonly limitations: readonly string[];
  readonly quality_checks: readonly string[];
  readonly status: ManufacturingProfileStatus;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export type ManufacturingProfileInput = Omit<ManufacturingProfile,"id" | "store_id" | "version" | "created_at" | "updated_at">;

export interface ProductTemplateAttribute {
  readonly key: string;
  readonly label: string;
  readonly value?: string;
  readonly options?: readonly string[];
}

export interface ManufacturingRules {
  readonly allowed_processes: readonly string[];
  readonly required_materials: readonly string[];
  readonly forbidden_changes: readonly string[];
  readonly quality_checks: readonly string[];
  /** Store-measured placement zones (see design-zones.ts). Omitted on save = keep the stored zones. */
  readonly design_zones?: readonly Readonly<Record<string,unknown>>[];
  /** Whether buyer-facing APP views should show factory process names. */
  readonly expose_processes_to_buyer?: boolean;
  /** Optional buyer-friendly display labels keyed by raw or canonical process name. */
  readonly process_display_labels?: Readonly<Record<string,string>>;
}

export interface ProductTemplate {
  readonly id: string;
  readonly store_id: string;
  readonly product_id: string;
  readonly template_key: string;
  readonly title: string;
  readonly category: string;
  readonly base_model: string;
  readonly fixed_attributes: readonly ProductTemplateAttribute[];
  readonly editable_attributes: readonly ProductTemplateAttribute[];
  readonly manufacturing_rules: ManufacturingRules;
  readonly status: ProductTemplateStatus;
  readonly version: number;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface ManagedProduct {
  readonly id: string;
  readonly store_id: string;
  readonly name: string;
  readonly category: string;
  readonly category_id: string | null;
  readonly status: string;
  readonly customizable: boolean;
  readonly variants: readonly { readonly manufacturing_spec: Readonly<Record<string,unknown>> }[];
}

export interface ProductTemplateContext {
  readonly product: ManagedProduct;
  readonly template: ProductTemplate | null;
  readonly manufacturingProfile: ManufacturingProfile | null;
  readonly manufacturingBinding: {
    readonly status: "ready" | "blocked";
    readonly issues: readonly { readonly code: string; readonly message: string }[];
  };
}

export interface CatalogTaskItemInput {
  readonly source_row: number | null;
  readonly target_type: "product" | "variant";
  readonly target_id: string | null;
  readonly payload: Readonly<Record<string,unknown>>;
}

export interface CatalogTaskInput {
  readonly task_type: CatalogTaskWriteType;
  readonly deployment_scope: "preview" | "production";
  readonly idempotency_key: string;
  readonly items: readonly CatalogTaskItemInput[];
}

export interface CatalogTask {
  readonly id: string;
  readonly store_id: string;
  readonly created_by: string;
  readonly deployment_scope: "preview" | "production";
  readonly task_type: CatalogTaskType;
  readonly status: "queued" | "running" | "retry_wait" | "completed" | "partial" | "failed" | "rolled_back";
  readonly idempotency_key: string;
  readonly request_fingerprint: string;
  readonly item_count: number;
  readonly success_count: number;
  readonly failure_count: number;
  readonly result: Readonly<Record<string,unknown>>;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface CatalogTaskCursor { readonly at:string;readonly id:string }
export interface CatalogTaskListQuery { readonly cursor:CatalogTaskCursor|null;readonly limit:number }
export interface CatalogTaskSummary {
  readonly id:string;
  readonly deployment_scope:CatalogTask["deployment_scope"];
  readonly task_type:CatalogTaskType;
  readonly status:CatalogTask["status"];
  readonly item_count:number;
  readonly success_count:number;
  readonly failure_count:number;
  readonly created_at:string;
  readonly updated_at:string;
}
export interface CatalogTaskPage { readonly items:readonly CatalogTaskSummary[];readonly nextCursor:string|null }
export interface CatalogTaskItemCursor { readonly sourceRow:number;readonly id:string }
export interface CatalogTaskItemListQuery { readonly cursor:CatalogTaskItemCursor|null;readonly limit:number }
export interface CatalogTaskItemSummary {
  readonly id:string;
  readonly source_row:number|null;
  readonly target_type:CatalogTaskItemInput["target_type"];
  readonly target_id:string|null;
  readonly status:"pending"|"processing"|"succeeded"|"failed"|"rolled_back"|"rollback_failed";
  readonly error_code:string|null;
  readonly error_message:string|null;
  readonly created_at:string;
  readonly updated_at:string;
}
export interface CatalogTaskItemPage { readonly items:readonly CatalogTaskItemSummary[];readonly nextCursor:string|null }
export interface CatalogTaskMutation { readonly task:CatalogTaskSummary;readonly idempotencyKey:string;readonly replayed:boolean }
export interface ProductImportPreflightError { readonly source_row:number;readonly code:string;readonly message:string }
export interface ProductImportPreflight {
  readonly valid:boolean;
  readonly checked_at:string;
  readonly task_type:"product_import";
  readonly deployment_scope:CatalogTaskInput["deployment_scope"];
  readonly item_count:number;
  readonly fingerprint:string|null;
  readonly items:readonly CatalogTaskItemInput[];
  readonly errors:readonly ProductImportPreflightError[];
}

export interface MerchantCatalogRepository {
  ensurePrincipal(principal: IdentityPrincipal): Promise<void>;
  findOwnedStore(accountId: string, managed?: boolean): Promise<MerchantStore | null>;
  submitStoreApplication(accountId: string,input: StoreApplicationInput): Promise<MerchantStore>;
  listStoreApplications(actorId:string,query:StoreGovernanceQueueQuery):Promise<StoreGovernanceQueuePage>;
  findStore(storeId: string): Promise<MerchantStore | null>;
  listStoreHistory(actorId:string,storeId:string,query:StoreGovernanceHistoryQuery):Promise<StoreGovernanceHistoryPage>;
  updateStoreQualification(input: { readonly storeId: string; readonly actorId: string; readonly qualificationType: string; readonly qualificationNumber: string; readonly expiresAt: string; readonly reason: string; readonly idempotencyKey: string; readonly sourceEventKey: string; readonly expectedRevision?: string }): Promise<StoreGovernanceMutation>;
  transitionStore(input: { readonly storeId: string; readonly actorId: string; readonly decision: StoreDecision; readonly reason: string; readonly idempotencyKey: string; readonly sourceEventKey: string; readonly expectedRevision?: string }, allowManagementBinding?: boolean): Promise<StoreGovernanceMutation>;
  updateStoreProfile(storeId: string,ownerId: string,patch: { readonly name: string; readonly description: string | null; readonly logo_url: string | null; readonly return_address?: StoreReturnAddress | null }): Promise<MerchantStore>;
  getManufacturingProfile(storeId: string): Promise<ManufacturingProfile | null>;
  saveManufacturingProfile(storeId: string,input: ManufacturingProfileInput): Promise<{ readonly profile: ManufacturingProfile; readonly templatesDeactivated: number }>;
  getProductTemplateContext(storeId: string,productId: string): Promise<ProductTemplateContext | null>;
  saveProductTemplate(storeId: string,productId: string,input: Omit<ProductTemplate,"id" | "store_id" | "product_id" | "template_key" | "category" | "version" | "created_at" | "updated_at">): Promise<ProductTemplateContext>;
  listCatalogTasks(actorId:string,storeId:string,query:CatalogTaskListQuery): Promise<CatalogTaskPage>;
  listCatalogTaskItems(actorId:string,storeId:string,taskId:string,query:CatalogTaskItemListQuery):Promise<CatalogTaskItemPage>;
  preflightProductImport(storeId:string,input:CatalogTaskInput):Promise<ProductImportPreflight>;
  executeCatalogTask(storeId: string,actorId: string,input: CatalogTaskInput): Promise<CatalogTaskMutation>;
  rollbackCatalogTask(storeId:string,actorId:string,taskId:string,idempotencyKey:string):Promise<CatalogTaskMutation>;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HTTPS_URL_PATTERN = /^https:\/\/[^\s]{1,2039}$/iu;
const PHONE_PATTERN = /^[+\d][\d\s()-]{5,24}$/u;

export function merchantCatalogError(message: string,statusCode = 400,code = "MERCHANT_CATALOG_INVALID"): Error {
  return Object.assign(new Error(message),{ statusCode,code,expose:true });
}

function text(value: unknown,label: string,min: number,max: number): string {
  const normalized = String(value ?? "").trim();
  if (normalized.length < min || normalized.length > max) {
    throw merchantCatalogError(`${label}长度必须为 ${min}-${max} 个字符`,400,"MERCHANT_INPUT_INVALID");
  }
  return normalized;
}

function optionalHttps(value: unknown,label: string): string | null {
  const normalized = String(value ?? "").trim();
  if (!normalized) return null;
  if (!HTTPS_URL_PATTERN.test(normalized)) throw merchantCatalogError(`${label}必须使用 HTTPS 地址`,400,"MERCHANT_URL_INVALID");
  return normalized;
}

function uniqueList(value: unknown,label: string,required = false): readonly string[] {
  const source = Array.isArray(value) ? value : String(value ?? "").split(/[\n,，]/u);
  const items = [...new Set(source.map(item=>String(item ?? "").trim()).filter(Boolean))];
  if ((required && !items.length) || items.length > 30 || items.some(item=>item.length>80)) {
    throw merchantCatalogError(`${label}需填写且最多 30 项，每项不超过 80 个字符`,400,"MERCHANT_LIST_INVALID");
  }
  return items;
}

export function requireMerchantUuid(value: unknown,label = "标识"): string {
  const normalized = String(value ?? "").trim().toLowerCase();
  if (!UUID_PATTERN.test(normalized)) throw merchantCatalogError(`${label}无效`,400,"MERCHANT_ID_INVALID");
  return normalized;
}

function catalogTaskCursorTimestamp(value:unknown):string {
  const result=String(value??"").trim();
  if(result.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?Z$/u.test(result)||!Number.isFinite(new Date(result).getTime()))throw new Error("invalid catalog task cursor timestamp");
  return result;
}

function catalogTaskPageLimit(value:unknown,label:string,code:string):number {
  const raw=value==null||value===""?"20":String(value).trim();
  if(!/^[0-9]+$/u.test(raw))throw merchantCatalogError(`${label}分页大小必须是 1–50 的整数`,400,code);
  const result=Number(raw);if(!Number.isInteger(result)||result<1||result>50)throw merchantCatalogError(`${label}分页大小必须是 1–50 的整数`,400,code);return result;
}

function catalogTaskScope(actorId:string,storeId:string):string {
  return createHash("sha256").update(`merchant-catalog-tasks:${requireMerchantUuid(actorId,"账号")}:${requireMerchantUuid(storeId,"店铺")}`).digest("hex");
}

export function encodeCatalogTaskCursor(at:unknown,id:unknown,actorId:string,storeId:string):string {
  return Buffer.from(JSON.stringify({v:1,at:catalogTaskCursorTimestamp(at),id:requireMerchantUuid(id,"目录任务"),scope:catalogTaskScope(actorId,storeId)}),"utf8").toString("base64url");
}

export function decodeCatalogTaskCursor(value:unknown,actorId:string,storeId:string):CatalogTaskCursor|null {
  if(value==null||value==="")return null;
  try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==catalogTaskScope(actorId,storeId))throw new Error("invalid");return{at:catalogTaskCursorTimestamp(parsed.at),id:requireMerchantUuid(parsed.id,"目录任务")};}catch{throw merchantCatalogError("目录任务分页游标无效或与当前账号、店铺不匹配",400,"CATALOG_TASK_CURSOR_INVALID");}
}

export function normalizeCatalogTaskListQuery(input:{readonly cursor?:unknown;readonly limit?:unknown},actorId:string,storeId:string):CatalogTaskListQuery {
  return{cursor:decodeCatalogTaskCursor(input.cursor,actorId,storeId),limit:catalogTaskPageLimit(input.limit,"目录任务","CATALOG_TASK_PAGE_LIMIT_INVALID")};
}

function catalogTaskItemScope(actorId:string,storeId:string,taskId:string):string {
  return createHash("sha256").update(`merchant-catalog-task-items:${requireMerchantUuid(actorId,"账号")}:${requireMerchantUuid(storeId,"店铺")}:${requireMerchantUuid(taskId,"目录任务")}`).digest("hex");
}

export function encodeCatalogTaskItemCursor(sourceRow:unknown,id:unknown,actorId:string,storeId:string,taskId:string):string {
  const row=Number(sourceRow);if(!Number.isInteger(row)||row<1||row>500)throw new Error("invalid catalog task item cursor source row");
  return Buffer.from(JSON.stringify({v:1,source_row:row,id:requireMerchantUuid(id,"目录任务项"),scope:catalogTaskItemScope(actorId,storeId,taskId)}),"utf8").toString("base64url");
}

export function decodeCatalogTaskItemCursor(value:unknown,actorId:string,storeId:string,taskId:string):CatalogTaskItemCursor|null {
  if(value==null||value==="")return null;
  try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>,sourceRow=Number(parsed.source_row);if(parsed.v!==1||parsed.scope!==catalogTaskItemScope(actorId,storeId,taskId)||!Number.isInteger(sourceRow)||sourceRow<1||sourceRow>500)throw new Error("invalid");return{sourceRow,id:requireMerchantUuid(parsed.id,"目录任务项")};}catch{throw merchantCatalogError("目录任务结果分页游标无效或与当前账号、店铺、任务不匹配",400,"CATALOG_TASK_ITEM_CURSOR_INVALID");}
}

export function normalizeCatalogTaskItemListQuery(input:{readonly cursor?:unknown;readonly limit?:unknown},actorId:string,storeId:string,taskId:string):CatalogTaskItemListQuery {
  return{cursor:decodeCatalogTaskItemCursor(input.cursor,actorId,storeId,taskId),limit:catalogTaskPageLimit(input.limit,"目录任务结果","CATALOG_TASK_ITEM_PAGE_LIMIT_INVALID")};
}

function governanceCursorTimestamp(value:unknown):string {
  const result=String(value??"").trim();
  if(result.length>80||!/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,6})?Z$/u.test(result)||!Number.isFinite(new Date(result).getTime()))throw new Error("invalid store governance cursor timestamp");
  return result;
}

function governancePageLimit(value:unknown,label:string,code:string):number {
  const raw=value==null||value===""?"20":String(value).trim();
  if(!/^[0-9]+$/u.test(raw))throw merchantCatalogError(`${label}分页大小必须是 1–50 的整数`,400,code);
  const result=Number(raw);if(!Number.isInteger(result)||result<1||result>50)throw merchantCatalogError(`${label}分页大小必须是 1–50 的整数`,400,code);return result;
}

function storeQueueScope(actorId:string,status:StoreGovernanceQueueStatus,qualification:StoreGovernanceQualificationFilter|null):string {
  return createHash("sha256").update(`store-governance-queue:${requireMerchantUuid(actorId,"管理员账号")}:${status}:${qualification??"all"}`).digest("hex");
}

export function encodeStoreGovernanceQueueCursor(at:unknown,id:unknown,asOf:unknown,actorId:string,status:StoreGovernanceQueueStatus,qualification:StoreGovernanceQualificationFilter|null):string {
  return Buffer.from(JSON.stringify({v:1,at:governanceCursorTimestamp(at),id:requireMerchantUuid(id,"店铺"),as_of:governanceCursorTimestamp(asOf),scope:storeQueueScope(actorId,status,qualification)}),"utf8").toString("base64url");
}

export function decodeStoreGovernanceQueueCursor(value:unknown,actorId:string,status:StoreGovernanceQueueStatus,qualification:StoreGovernanceQualificationFilter|null):StoreGovernanceQueueCursor|null {
  if(value==null||value==="")return null;
  try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==storeQueueScope(actorId,status,qualification))throw new Error("invalid");return{at:governanceCursorTimestamp(parsed.at),id:requireMerchantUuid(parsed.id,"店铺"),asOf:governanceCursorTimestamp(parsed.as_of)};}catch{throw merchantCatalogError("店铺治理队列分页游标无效或与当前管理员、状态或资质筛选不匹配",400,"STORE_GOVERNANCE_QUEUE_CURSOR_INVALID");}
}

export function normalizeStoreGovernanceQueueQuery(input:{readonly status?:unknown;readonly qualification?:unknown;readonly cursor?:unknown;readonly limit?:unknown},actorId:string):StoreGovernanceQueueQuery {
  const status=String(input.status||"pending") as StoreGovernanceQueueStatus,qualification=input.qualification==null||input.qualification===""?null:String(input.qualification) as StoreGovernanceQualificationFilter;
  if(!["pending","active","rejected","disabled"].includes(status))throw merchantCatalogError("商家治理队列状态不正确",400,"STORE_GOVERNANCE_STATUS_INVALID");
  if(qualification&&(!["current","expiring","expired","missing","renewal_pending"].includes(qualification)||status!=="active"))throw merchantCatalogError("资质队列类型不正确",400,"STORE_GOVERNANCE_QUALIFICATION_INVALID");
  return{status,qualification,cursor:decodeStoreGovernanceQueueCursor(input.cursor,actorId,status,qualification),limit:governancePageLimit(input.limit,"店铺治理队列","STORE_GOVERNANCE_QUEUE_PAGE_LIMIT_INVALID")};
}

function storeHistoryScope(actorId:string,storeId:string):string { return createHash("sha256").update(`store-governance-history:${requireMerchantUuid(actorId,"管理员账号")}:${requireMerchantUuid(storeId,"店铺")}`).digest("hex"); }

export function encodeStoreGovernanceHistoryCursor(at:unknown,id:unknown,actorId:string,storeId:string):string { return Buffer.from(JSON.stringify({v:1,at:governanceCursorTimestamp(at),id:requireMerchantUuid(id,"治理事件"),scope:storeHistoryScope(actorId,storeId)}),"utf8").toString("base64url"); }

export function decodeStoreGovernanceHistoryCursor(value:unknown,actorId:string,storeId:string):StoreGovernanceHistoryCursor|null {
  if(value==null||value==="")return null;
  try{const raw=String(value);if(raw.length>1000||!/^[A-Za-z0-9_-]+$/u.test(raw))throw new Error("invalid");const parsed=JSON.parse(Buffer.from(raw,"base64url").toString("utf8")) as Record<string,unknown>;if(parsed.v!==1||parsed.scope!==storeHistoryScope(actorId,storeId))throw new Error("invalid");return{at:governanceCursorTimestamp(parsed.at),id:requireMerchantUuid(parsed.id,"治理事件")};}catch{throw merchantCatalogError("店铺治理历史分页游标无效或与当前管理员、店铺不匹配",400,"STORE_GOVERNANCE_HISTORY_CURSOR_INVALID");}
}

export function normalizeStoreGovernanceHistoryQuery(input:{readonly cursor?:unknown;readonly limit?:unknown},actorId:string,storeId:string):StoreGovernanceHistoryQuery { return{cursor:decodeStoreGovernanceHistoryCursor(input.cursor,actorId,storeId),limit:governancePageLimit(input.limit,"店铺治理历史","STORE_GOVERNANCE_HISTORY_PAGE_LIMIT_INVALID")}; }

export function normalizeStoreApplication(body: Record<string,unknown>): StoreApplicationInput {
  if (body.accept_agreement !== true) throw merchantCatalogError("必须同意商家服务协议",400,"STORE_AGREEMENT_REQUIRED");
  const storeType = String(body.store_type ?? "");
  const entityType = String(body.entity_type ?? "");
  if (!["brand","creator","merchant"].includes(storeType)) throw merchantCatalogError("店铺类型无效",400,"STORE_TYPE_INVALID");
  if (!["individual","sole_proprietor","company"].includes(entityType)) throw merchantCatalogError("主体类型无效",400,"STORE_ENTITY_TYPE_INVALID");
  const contactPhone = text(body.contact_phone,"联系电话",6,25);
  if (!PHONE_PATTERN.test(contactPhone)) throw merchantCatalogError("联系电话格式无效",400,"STORE_PHONE_INVALID");
  const rawCreditCode = String(body.credit_code ?? "").trim();
  const creditCode = rawCreditCode ? validateUnifiedSocialCreditCode(rawCreditCode).normalized : undefined;
  const rawLegalRep = String(body.legal_rep_name ?? "").trim();
  const legalRepName = rawLegalRep ? text(rawLegalRep, "法定代表人/经营者姓名", 2, 40) : undefined;
  const rawLicenseFile = String(body.license_file_id ?? "").trim();
  const licenseFileId = rawLicenseFile ? requireTrustUuid(rawLicenseFile, "营业执照文件") : undefined;
  const rawReturnAddress = body.return_address;
  const returnAddress = rawReturnAddress && typeof rawReturnAddress === "object" && Object.values(rawReturnAddress as Record<string, unknown>).some(v => String(v ?? "").trim().length > 0)
    ? normalizeStoreReturnAddress(rawReturnAddress) ?? undefined
    : undefined;
  return {
    name:text(body.name,"店铺名称",2,80),
    store_type:storeType as StoreApplicationInput["store_type"],
    logo_url:optionalHttps(body.logo_url,"店铺标志"),
    description:text(body.description,"店铺简介",4,500),
    application:{
      entity_type:entityType as "individual" | "sole_proprietor" | "company",
      entity_name:text(body.entity_name,"主体名称",2,120),
      contact_name:text(body.contact_name,"联系人",2,60),
      contact_phone:contactPhone,
      product_categories:uniqueList(body.product_categories,"经营类目",true),
      agreement_version:"2026-07",
      ...(creditCode ? { credit_code: creditCode } : {}),
      ...(legalRepName ? { legal_rep_name: legalRepName } : {}),
      ...(licenseFileId ? { license_file_id: licenseFileId } : {}),
      ...(returnAddress ? { return_address: returnAddress } : {}),
    },
  };
}

export function normalizeStoreReturnAddress(value: unknown): StoreReturnAddress | null {
  if (value === null || value === "") return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw merchantCatalogError("退货收件地址格式无效", 400, "STORE_RETURN_ADDRESS_INVALID");
  }
  const source = value as Record<string, unknown>;
  const recipient = text(source.recipient, "退货收件人", 1, 60);
  const phone = text(source.phone, "退货联系电话", 6, 30);
  const province = text(source.province, "退货省份", 1, 40);
  const city = text(source.city, "退货城市", 1, 40);
  const district = String(source.district ?? "").trim().slice(0, 40);
  const detail = text(source.detail, "退货详细地址", 4, 200);
  return { recipient, phone, province, city, district, detail };
}

export function normalizeStoreProfile(body: Record<string,unknown>,current: MerchantStore) {
  return {
    name:body.name === undefined ? current.name : text(body.name,"店铺名称",2,80),
    description:body.description === undefined ? current.description : text(body.description,"店铺简介",4,500),
    // An unchanged logo (including a platform-hosted relative path) is kept; a new one must be HTTPS.
    logo_url:body.logo_url === undefined || String(body.logo_url ?? "").trim() === (current.logo_url ?? "") ? current.logo_url : optionalHttps(body.logo_url,"店铺标志"),
    ...(body.return_address === undefined ? {} : { return_address: normalizeStoreReturnAddress(body.return_address) }),
  };
}

export function qualificationState(store: Pick<MerchantStore,"qualification_expires_at">,now = Date.now()): QualificationState {
  if (!store.qualification_expires_at) return "missing";
  const expiry = Date.parse(store.qualification_expires_at);
  if (!Number.isFinite(expiry) || expiry <= now) return "expired";
  return expiry-now <= 30*86_400_000 ? "expiring" : "current";
}

export function normalizeManufacturingProfile(body: Record<string,unknown>): ManufacturingProfileInput {
  const status: ManufacturingProfileStatus = body.status === "active" ? "active" : "draft";
  const profile = {
    equipment:uniqueList(body.equipment,"设备",false),
    materials:uniqueList(body.materials,"材料",false),
    process:uniqueList(body.process,"工艺",status==="active"),
    limitations:uniqueList(body.limitations,"生产限制",false),
    quality_checks:uniqueList(body.quality_checks,"质检能力",false),
    status,
  };
  return profile;
}

function normalizeAttributes(value: unknown,label: string,prefix: string): readonly ProductTemplateAttribute[] {
  if (!Array.isArray(value)) return [];
  const items = value.slice(0,20).flatMap((candidate,index)=>{
    if (!candidate || typeof candidate!=="object" || Array.isArray(candidate)) return [];
    const item=candidate as Record<string,unknown>;
    const attributeLabel=String(item.label ?? "").trim();
    if (!attributeLabel) return [];
    const attributeValue=String(item.value ?? "").trim();
    return [{
      key:String(item.key ?? `${prefix}_${index+1}`).trim().slice(0,80) || `${prefix}_${index+1}`,
      label:text(attributeLabel,label,1,60),
      ...(attributeValue ? { value:text(attributeValue,`${label}说明`,1,160) } : {}),
      ...(Array.isArray(item.options) ? { options:uniqueList(item.options,`${label}选项`) } : {}),
    }];
  });
  if (new Set(items.map(item=>item.label)).size!==items.length) throw merchantCatalogError(`${label}名称不能重复`);
  return items;
}

function normalizeExposeProcessesToBuyer(value: unknown): { expose_processes_to_buyer?: boolean } {
  if (value === undefined || value === null) return {};
  if (typeof value !== "boolean") throw merchantCatalogError("是否向买家展示工艺必须为布尔值",400,"MERCHANT_INPUT_INVALID");
  return { expose_processes_to_buyer: value };
}

function normalizeProcessDisplayLabels(value: unknown): { process_display_labels?: Readonly<Record<string,string>> } {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) throw merchantCatalogError("工艺展示名称映射格式无效",400,"MERCHANT_INPUT_INVALID");
  const entries = Object.entries(value as Record<string,unknown>);
  if (entries.length > 30) throw merchantCatalogError("工艺展示名称映射最多 30 项",400,"MERCHANT_LIST_INVALID");
  const result: Record<string,string> = {};
  for (const [rawKey,rawLabel] of entries) {
    const key = String(rawKey ?? "").trim();
    const label = String(rawLabel ?? "").trim();
    if (!key || key.length > 80 || !label || label.length > 80
      || [...key].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)
      || [...label].some(ch => ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127)) {
      throw merchantCatalogError("工艺展示名称映射每项长度须为 1-80 个有效字符",400,"MERCHANT_INPUT_INVALID");
    }
    result[key] = label;
  }
  return Object.keys(result).length ? { process_display_labels: Object.freeze(result) } : {};
}

function profileSupportsProcess(profileProcesses: readonly string[], candidate: string): boolean {
  if (profileProcesses.includes(candidate)) return true;
  const candidateKey = canonicalCraftKey(candidate);
  return Boolean(candidateKey) && profileProcesses.some(item => canonicalCraftKey(item) === candidateKey);
}

/** Zones are all-or-nothing: each must be well formed, sit at one of the template's options (when a position selector is declared) and use its processes. */
function templateZones(value: unknown,editable: readonly ProductTemplateAttribute[],processesSource: unknown): { design_zones?: readonly Readonly<Record<string,unknown>>[] } {
  if (value===undefined || value===null) return {};
  if (!Array.isArray(value) || value.length>12) throw merchantCatalogError("设计区域最多 12 个",400,"TEMPLATE_DESIGN_ZONES_INVALID");
  const allowedProcesses=uniqueList(processesSource,"可用工艺");
  const parsed: Array<{ raw: Record<string,unknown>; zone: ReturnType<typeof designZones>[number] }> = [];
  for (const item of value) {
    const source=item && typeof item==="object" && !Array.isArray(item) ? item as Record<string,unknown> : {};
    const issue=zoneGeometryIssue(source);
    if (issue) throw merchantCatalogError(`设计区域「${String(source.option ?? "")}」的 ${issue} 不符合要求，请在区域编辑器里重新调整`,400,"TEMPLATE_DESIGN_ZONES_INVALID");
    const zone=designZones([item])[0];
    if (!zone) throw merchantCatalogError(`设计区域「${String(source.option ?? "")}」的照片需来自平台图库并已校验`,400,"TEMPLATE_DESIGN_ZONES_INVALID");
    parsed.push({ raw: source, zone });
  }
  const positionOptions=declaredPositionOptions(editable,parsed.map(entry=>entry.zone.option));
  const seen=new Set<string>();
  const normalizedZones: Readonly<Record<string,unknown>>[] = [];
  for (const { raw, zone } of parsed) {
    const key=`${zone.kind}:${zone.option}`;
    const canonicalAllowed=new Set(allowedProcesses.map(process=>canonicalDesignZoneProcess(process,zone.kind)));
    if ((positionOptions && !positionOptions.has(zone.option))
      || zone.processes.some(process=>!canonicalAllowed.has(canonicalDesignZoneProcess(process,zone.kind)))
      || seen.has(key)) {
      throw merchantCatalogError("设计区域需使用模板的可选位置与可用工艺，且每个位置只能有一个区域",400,"TEMPLATE_DESIGN_ZONES_INVALID");
    }
    seen.add(key);
    const cloned = JSON.parse(JSON.stringify(raw)) as Record<string,unknown>;
    cloned.processes = [...zone.processes];
    normalizedZones.push(Object.freeze(cloned));
  }
  // An explicit empty list clears the stored zones; an omitted key keeps them (see saveProductTemplate).
  return { design_zones:Object.freeze(normalizedZones) };
}

export function normalizeProductTemplate(body: Record<string,unknown>,product: ManagedProduct,profile: ManufacturingProfile | null) {
  const status: ProductTemplateStatus = body.status === "active" ? "active" : body.status === "archived" ? "archived" : "draft";
  const rulesSource = (body.manufacturing_rules ?? body.manufacturingRules ?? {}) as Record<string,unknown>;
  const fixed=normalizeAttributes(body.fixed_attributes ?? body.fixedAttributes,"固定属性","fixed");
  const editable=normalizeAttributes(body.editable_attributes ?? body.editableAttributes,"可编辑属性","editable");
  const rules: ManufacturingRules = {
    allowed_processes:uniqueList(rulesSource.allowed_processes ?? rulesSource.allowedProcesses,"可用工艺"),
    required_materials:uniqueList(rulesSource.required_materials ?? rulesSource.requiredMaterials,"必需材料"),
    forbidden_changes:uniqueList(rulesSource.forbidden_changes ?? rulesSource.forbiddenChanges,"禁止变更"),
    quality_checks:uniqueList(rulesSource.quality_checks ?? rulesSource.qualityChecks,"质检要求"),
    ...templateZones(rulesSource.design_zones ?? rulesSource.designZones,editable,rulesSource.allowed_processes ?? rulesSource.allowedProcesses),
    ...normalizeExposeProcessesToBuyer(rulesSource.expose_processes_to_buyer ?? rulesSource.exposeProcessesToBuyer),
    ...normalizeProcessDisplayLabels(rulesSource.process_display_labels ?? rulesSource.processDisplayLabels),
  };
  const rawBaseModel = body.base_model ?? body.baseModel;
  const baseModelInput = typeof rawBaseModel === "string" && rawBaseModel.trim() ? rawBaseModel : product.name;
  const result={
    title:text(body.title ?? `${product.name}定制模板`,"模板名称",2,120),
    base_model:text(baseModelInput,"基础型号",1,160),
    fixed_attributes:fixed,editable_attributes:editable,manufacturing_rules:rules,status,
  };
  if (status==="active") {
    if (!product.customizable || !["draft","rejected","active"].includes(product.status)) throw merchantCatalogError("商品须开启定制能力且未归档或锁定，模板才能启用",409,"TEMPLATE_PRODUCT_NOT_ACTIVE");
    if (!profile || profile.status!=="active") throw merchantCatalogError("请先完整维护并启用制造能力档案",409,"MANUFACTURING_PROFILE_REQUIRED");
    if (!rules.allowed_processes.length && !editable.length) throw merchantCatalogError("启用模板前请至少选择一项可用工艺或可定制内容",400,"TEMPLATE_INCOMPLETE");
    if (fixed.some(item=>!item.value) || editable.some(item=>!item.options?.length)) throw merchantCatalogError("固定属性需填写边界，可编辑属性需填写选项",400,"TEMPLATE_ATTRIBUTES_INCOMPLETE");
    const fixedLabels=new Set(fixed.map(item=>item.label));
    if (editable.some(item=>fixedLabels.has(item.label))) throw merchantCatalogError("固定属性与可编辑属性不能重名",400,"TEMPLATE_ATTRIBUTE_CONFLICT");
    if (rules.allowed_processes.some(item=>!profileSupportsProcess(profile.process,item)) || rules.required_materials.some(item=>!profile.materials.includes(item))) {
      throw merchantCatalogError("模板使用了制造档案未声明的工艺或材料",409,"TEMPLATE_PROFILE_MISMATCH");
    }
  }
  return result;
}

export function evaluateManufacturingBinding(product: ManagedProduct,profile: ManufacturingProfile | null,template: ProductTemplate | null): ProductTemplateContext["manufacturingBinding"] {
  const issues: Array<{ code:string;message:string }> = [];
  if (product.status!=="active") issues.push({ code:"PRODUCT_NOT_ACTIVE",message:"商品尚未上架" });
  if (!product.customizable) issues.push({ code:"PRODUCT_NOT_CUSTOMIZABLE",message:"商品未开启定制能力" });
  if (!profile || profile.status!=="active") issues.push({ code:"PROFILE_NOT_ACTIVE",message:"制造档案未启用" });
  if (!template || template.status!=="active") issues.push({ code:"TEMPLATE_NOT_ACTIVE",message:"商品模板未启用" });
  if (profile && template) {
    if (template.manufacturing_rules.allowed_processes.some(item=>!profileSupportsProcess(profile.process,item))) issues.push({ code:"PROCESS_UNSUPPORTED",message:"存在制造档案不支持的工艺" });
    if (template.manufacturing_rules.required_materials.some(item=>!profile.materials.includes(item))) issues.push({ code:"MATERIAL_UNSUPPORTED",message:"存在制造档案不支持的材料" });
  }
  return { status:issues.length ? "blocked" : "ready",issues };
}

export function normalizeCatalogTask(body: Record<string,unknown>): CatalogTaskInput {
  const taskType=String(body.task_type ?? body.taskType ?? "product_import");
  const scope=String(body.deployment_scope ?? body.deploymentScope ?? "production");
  if (!["price_adjust","stock_adjust","status_change","product_import"].includes(taskType)) throw merchantCatalogError("目录任务类型无效",400,"CATALOG_TASK_TYPE_INVALID");
  assertCatalogTaskWriteSupported(taskType);
  if (!["preview","production"].includes(scope)) throw merchantCatalogError("目录任务发布范围无效",400,"CATALOG_TASK_SCOPE_INVALID");
  const rawItems=Array.isArray(body.items) ? body.items : [];
  if (!rawItems.length || rawItems.length>500) throw merchantCatalogError("目录任务需包含 1-500 项",400,"CATALOG_TASK_ITEMS_INVALID");
  return {
    task_type:taskType,
    deployment_scope:scope as "preview" | "production",
    idempotency_key:requireMerchantUuid(body.idempotency_key ?? body.idempotencyKey,"幂等键"),
    items:rawItems.map((candidate,index)=>{
      if (!candidate || typeof candidate!=="object" || Array.isArray(candidate)) throw merchantCatalogError(`第 ${index+1} 项格式无效`);
      const item=candidate as Record<string,unknown>;
      return {
        source_row:Number.isInteger(Number(item.source_row)) ? Number(item.source_row) : index+1,
        target_type:item.target_type==="variant" ? "variant" : "product",
        target_id:item.target_id ? requireMerchantUuid(item.target_id,"目标") : null,
        payload:{ ...(item.payload && typeof item.payload==="object" && !Array.isArray(item.payload) ? item.payload as Record<string,unknown> : item) },
      };
    }),
  };
}

export function assertCatalogTaskWriteSupported(taskType:unknown): asserts taskType is CatalogTaskWriteType {
  if(taskType!=="product_import")throw merchantCatalogError("该目录批处理写入尚未具备版本、领域权威与回执合同，当前不可执行",409,"CATALOG_TASK_WRITE_NOT_AVAILABLE");
}

export function assertCatalogTaskExecutionSupported(input:CatalogTaskInput):void {
  assertCatalogTaskWriteSupported(input.task_type);
  if(input.deployment_scope!=="production")throw merchantCatalogError("预览范围只允许预检，不能执行写入",409,"CATALOG_TASK_PREVIEW_EXECUTION_NOT_AVAILABLE");
}

export function catalogTaskFingerprint(input: CatalogTaskInput): string {
  const normalized={...input,items:input.items.map(item=>{
    if(!item.payload.category_id)return item;
    const {category:_authoritativeDisplayName,...payload}=item.payload;void _authoritativeDisplayName;return{...item,payload};
  })};
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

export function catalogTaskRollbackFingerprint(storeId:string,taskId:string):string {
  return createHash("sha256").update(JSON.stringify({action:"rollback",store_id:requireMerchantUuid(storeId,"店铺"),task_id:requireMerchantUuid(taskId,"目录任务")})).digest("hex");
}
