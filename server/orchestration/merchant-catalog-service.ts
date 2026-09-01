import type { IdentityPrincipal } from "../context/account.ts";
import { assertPermission,type PlatformGovernanceRepository } from "../context/platform-governance.ts";
import {
  merchantCatalogError,
  normalizeCatalogTask,
  normalizeManufacturingProfile,
  normalizeProductTemplate,
  normalizeStoreApplication,
  normalizeStoreProfile,
  requireMerchantUuid,
  type CatalogTaskInput,
  type MerchantCatalogRepository,
  type StoreDecision,
  type StoreStatus,
} from "../context/merchant-catalog.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";

function record(value: unknown): Record<string,unknown> {
  if (!value || typeof value!=="object" || Array.isArray(value)) throw merchantCatalogError("请求内容格式无效");
  return value as Record<string,unknown>;
}

function boundedLimit(value: unknown,fallback = 30): number {
  const parsed=Math.trunc(Number(value || fallback));
  return Number.isFinite(parsed) ? Math.min(100,Math.max(1,parsed)) : fallback;
}

function governanceKey(body: Record<string,unknown>,headerValue: unknown): string {
  const bodyKey=requireMerchantUuid(body.idempotency_key,"幂等键");
  const rawHeader=Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const headerKey=requireMerchantUuid(rawHeader,"幂等键");
  if (bodyKey!==headerKey) throw merchantCatalogError("请求头与请求体的幂等键不一致",400,"STORE_GOVERNANCE_IDEMPOTENCY_KEY_MISMATCH");
  return bodyKey;
}

export function createMerchantCatalogService(repository: MerchantCatalogRepository,platform?: PlatformGovernanceRepository) {
  const platformAuthorizer=platform ? createPlatformAuthorizer(platform) : null;
  async function prepare(principal: IdentityPrincipal): Promise<void> { await repository.ensurePrincipal(principal); }
  async function activeStore(principal: IdentityPrincipal) {
    await prepare(principal);
    if (principal.role!=="merchant" && principal.role!=="admin") throw merchantCatalogError("当前账号没有商家权限",403,"MERCHANT_ROLE_REQUIRED");
    const store=await repository.findOwnedStore(principal.accountId);
    if (!store || store.status!=="active") throw merchantCatalogError("当前账号没有可管理的营业店铺",403,"ACTIVE_STORE_REQUIRED");
    return store;
  }
  async function admin(principal: IdentityPrincipal,permission: "platform.merchant.read" | "platform.merchant.review" | "platform.merchant.govern") {
    if (!platformAuthorizer) throw merchantCatalogError("平台商家授权服务不可用",503,"MERCHANT_PLATFORM_AUTHORIZER_UNAVAILABLE");
    const access=await platformAuthorizer.authorize(principal,"platform.merchant.read");
    assertPermission(access,permission);
    await prepare(principal);
    return access;
  }
  return {
    async getStoreApplication(principal: IdentityPrincipal) { await prepare(principal);return { store:await repository.findOwnedStore(principal.accountId) }; },
    async submitStoreApplication(principal: IdentityPrincipal,body: unknown) {
      await prepare(principal);
      return repository.submitStoreApplication(principal.accountId,normalizeStoreApplication(record(body)));
    },
    async listStoreApplications(principal: IdentityPrincipal,query: { readonly status?: string | null;readonly qualification?: string | null;readonly limit?: string | null }) {
      await admin(principal,"platform.merchant.read");
      const status=String(query.status || "pending") as StoreStatus;
      const qualification=query.qualification ? String(query.qualification) : null;
      if (!["pending","active","rejected","disabled"].includes(status)) throw merchantCatalogError("商家治理队列状态不正确",400,"STORE_GOVERNANCE_STATUS_INVALID");
      if (qualification && (!["current","expiring","expired","missing"].includes(qualification) || status!=="active")) throw merchantCatalogError("资质队列类型不正确",400,"STORE_GOVERNANCE_QUALIFICATION_INVALID");
      const items=await repository.listStoreApplications({ status,qualification:qualification as "current" | "expiring" | "expired" | "missing" | null,limit:boundedLimit(query.limit) });
      return { items,has_more:false,next_cursor:null };
    },
    async getStoreApplicationDetail(principal: IdentityPrincipal,storeId: string) {
      await admin(principal,"platform.merchant.read");const item=await repository.findStore(requireMerchantUuid(storeId,"店铺"));
      if (!item) throw merchantCatalogError("店铺申请不存在",404,"STORE_NOT_FOUND");return item;
    },
    async getStoreApplicationHistory(principal: IdentityPrincipal,storeId: string,limit: unknown) {
      await admin(principal,"platform.merchant.read");return { items:await repository.listStoreHistory(requireMerchantUuid(storeId,"店铺"),boundedLimit(limit)),has_more:false,next_cursor:null };
    },
    async updateStoreQualification(principal: IdentityPrincipal,storeId: string,body: unknown,headerKey: unknown) {
      await admin(principal,"platform.merchant.govern");const input=record(body);
      const qualificationType=String(input.qualification_type || "").trim();const qualificationNumber=String(input.qualification_number || "").trim();
      const reason=String(input.reason || "").trim();const expiresAt=new Date(String(input.qualification_expires_at || ""));
      if (qualificationType.length<2 || qualificationType.length>80 || qualificationNumber.length<4 || qualificationNumber.length>120 || reason.length<4 || reason.length>500 || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime()<=Date.now()) {
        throw merchantCatalogError("请完整填写资质类型、编号、未来到期日和更新依据",400,"STORE_QUALIFICATION_INVALID");
      }
      const key=governanceKey(input,headerKey);
      const result=await repository.updateStoreQualification({ storeId:requireMerchantUuid(storeId,"店铺"),actorId:principal.accountId,qualificationType,qualificationNumber,expiresAt:expiresAt.toISOString(),reason,idempotencyKey:key,sourceEventKey:`store-qualification:${principal.accountId}:${key}` });
      return { item:result.item,key:result.idempotencyKey,replayed:result.replayed };
    },
    async transitionStore(principal: IdentityPrincipal,storeId: string,body: unknown,headerKey: unknown) {
      const access=await admin(principal,"platform.merchant.read");const input=record(body);const decision=String(input.decision || "") as StoreDecision;
      if (!["approve","reject","disable","restore"].includes(decision)) throw merchantCatalogError("商家治理操作不正确",400,"STORE_GOVERNANCE_DECISION_INVALID");
      assertPermission(access,["approve","reject"].includes(decision) ? "platform.merchant.review" : "platform.merchant.govern");
      const reason=String(input.reason || "").trim();
      if (["reject","disable","restore"].includes(decision) && reason.length<4) throw merchantCatalogError("请填写至少 4 个字符的明确原因",400,"STORE_GOVERNANCE_REASON_REQUIRED");
      const key=governanceKey(input,headerKey);
      const result=await repository.transitionStore({ storeId:requireMerchantUuid(storeId,"店铺"),actorId:principal.accountId,decision,reason,idempotencyKey:key,sourceEventKey:`store-governance:${principal.accountId}:${key}` });
      return { item:result.item,key:result.idempotencyKey,replayed:result.replayed };
    },
    async getMerchantStore(principal: IdentityPrincipal) {
      await prepare(principal);const store=await repository.findOwnedStore(principal.accountId);return { store:store?.status==="active" ? store : null };
    },
    async updateMerchantStore(principal: IdentityPrincipal,body: unknown) {
      const store=await activeStore(principal);return { store:await repository.updateStoreProfile(store.id,principal.accountId,normalizeStoreProfile(record(body),store)) };
    },
    async getManufacturingProfile(principal: IdentityPrincipal) { const store=await activeStore(principal);return { profile:await repository.getManufacturingProfile(store.id) }; },
    async saveManufacturingProfile(principal: IdentityPrincipal,body: unknown) { const store=await activeStore(principal);return repository.saveManufacturingProfile(store.id,normalizeManufacturingProfile(record(body))); },
    async getProductTemplate(principal: IdentityPrincipal,productId: string) {
      const store=await activeStore(principal);const context=await repository.getProductTemplateContext(store.id,requireMerchantUuid(productId,"商品"));
      if (!context) throw merchantCatalogError("商品不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND");return context;
    },
    async saveProductTemplate(principal: IdentityPrincipal,productId: string,body: unknown) {
      const store=await activeStore(principal);const id=requireMerchantUuid(productId,"商品");const current=await repository.getProductTemplateContext(store.id,id);
      if (!current) throw merchantCatalogError("商品不属于当前店铺",404,"MERCHANT_PRODUCT_NOT_FOUND");
      if (["pending_review","suspended"].includes(current.product.status)) throw merchantCatalogError("审核或治理中的商品不能修改模板",409,"PRODUCT_TEMPLATE_LOCKED");
      return repository.saveProductTemplate(store.id,id,normalizeProductTemplate(record(body),current.product,current.manufacturingProfile));
    },
    async listCatalogTasks(principal: IdentityPrincipal,limit: unknown) { const store=await activeStore(principal);return { items:await repository.listCatalogTasks(store.id,boundedLimit(limit)) }; },
    async preflightCatalogTask(principal: IdentityPrincipal,body: unknown) {
      await activeStore(principal);const input=normalizeCatalogTask(record(body));return { valid:true,task_type:input.task_type,deployment_scope:input.deployment_scope,item_count:input.items.length,errors:[] };
    },
    async executeCatalogTask(principal: IdentityPrincipal,body: unknown) {
      const store=await activeStore(principal);return repository.executeCatalogTask(store.id,principal.accountId,normalizeCatalogTask(record(body)));
    },
    async rollbackCatalogTask(principal: IdentityPrincipal,taskId: string) { const store=await activeStore(principal);return repository.rollbackCatalogTask(store.id,requireMerchantUuid(taskId,"目录任务")); },
    async preflightProductImport(principal: IdentityPrincipal,body: unknown) {
      await activeStore(principal);const input=normalizeCatalogTask(productImportTask(record(body)));
      return { valid:true,task_type:input.task_type,deployment_scope:input.deployment_scope,item_count:input.items.length,errors:[] };
    },
    async executeProductImport(principal: IdentityPrincipal,body: unknown) {
      const store=await activeStore(principal);const task=await repository.executeCatalogTask(store.id,principal.accountId,normalizeCatalogTask(productImportTask(record(body))));
      return { task,items:Array.isArray(task.result.items) ? task.result.items : [],count:task.success_count };
    },
  };
}

function productImportTask(body: Record<string,unknown>): CatalogTaskInput & Record<string,unknown> {
  return {
    task_type:"product_import",deployment_scope:body.deployment_scope==="preview" ? "preview" : "production",
    idempotency_key:String(body.idempotency_key ?? body.idempotencyKey ?? ""),
    items:(Array.isArray(body.items) ? body.items : []).map((item,index)=>({ source_row:index+1,target_type:"product" as const,target_id:null,payload:record(item) })),
  };
}

export type MerchantCatalogService = ReturnType<typeof createMerchantCatalogService>;
