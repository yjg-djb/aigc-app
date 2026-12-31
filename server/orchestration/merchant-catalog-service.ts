import type { IdentityPrincipal } from "../context/account.ts";
import { assertPermission,type PlatformGovernanceRepository } from "../context/platform-governance.ts";
import {
  merchantCatalogError,
  normalizeCatalogTaskItemListQuery,
  normalizeCatalogTaskListQuery,
  normalizeCatalogTask,
  normalizeManufacturingProfile,
  normalizeProductTemplate,
  normalizeStoreGovernanceHistoryQuery,
  normalizeStoreGovernanceQueueQuery,
  normalizeStoreApplication,
  normalizeStoreProfile,
  requireMerchantUuid,
  type CatalogTaskInput,
  type MerchantCatalogRepository,
  type StoreDecision,
} from "../context/merchant-catalog.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";

function record(value: unknown): Record<string,unknown> {
  if (!value || typeof value!=="object" || Array.isArray(value)) throw merchantCatalogError("请求内容格式无效");
  return value as Record<string,unknown>;
}

function governanceKey(body: Record<string,unknown>,headerValue: unknown): string {
  const bodyKey=requireMerchantUuid(body.idempotency_key,"幂等键");
  const rawHeader=Array.isArray(headerValue) ? headerValue[0] : headerValue;
  const headerKey=requireMerchantUuid(rawHeader,"幂等键");
  if (bodyKey!==headerKey) throw merchantCatalogError("请求头与请求体的幂等键不一致",400,"STORE_GOVERNANCE_IDEMPOTENCY_KEY_MISMATCH");
  return bodyKey;
}

function catalogTaskKey(body:Record<string,unknown>,headerValue:unknown):string {
  const bodyKey=requireMerchantUuid(body.idempotency_key??body.idempotencyKey,"幂等键"),rawHeader=Array.isArray(headerValue)?headerValue[0]:headerValue,headerKey=requireMerchantUuid(rawHeader,"幂等键");
  if(bodyKey!==headerKey)throw merchantCatalogError("请求头与请求体的目录任务幂等键不一致",400,"CATALOG_TASK_IDEMPOTENCY_KEY_MISMATCH");return bodyKey;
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
    async getStoreApplication(principal: IdentityPrincipal) { await prepare(principal);return { store:await repository.findOwnedStore(principal.accountId,false) }; },
    async submitStoreApplication(principal: IdentityPrincipal,body: unknown) {
      await prepare(principal);
      return repository.submitStoreApplication(principal.accountId,normalizeStoreApplication(record(body)));
    },
    async listActiveStoreOptions(principal: IdentityPrincipal) {
      if (!platform || !platformAuthorizer) throw merchantCatalogError("平台商家授权服务不可用",503,"MERCHANT_PLATFORM_AUTHORIZER_UNAVAILABLE");
      await platformAuthorizer.prepare(principal);
      const access=await platform.access(principal.accountId);
      const allowed=["platform.merchant.read","platform.catalog.read","platform.policy.read","platform.finance.read","platform.orders.read"];
      if (access.userId!==principal.accountId || (!access.permissions.includes("*") && !allowed.some(perm=>access.permissions.includes(perm)))) {
        throw merchantCatalogError("当前账号没有读取店铺选项的权限",403,"PLATFORM_PERMISSION_DENIED");
      }
      await prepare(principal);
      const page=await repository.listStoreApplications(principal.accountId,normalizeStoreGovernanceQueueQuery({ status:"active",limit:"50" },principal.accountId));
      return { items:page.items.map(item=>({ id:item.id,name:item.name })) };
    },
    async listStoreApplications(principal: IdentityPrincipal,query: { readonly status?: unknown;readonly qualification?: unknown;readonly cursor?: unknown;readonly limit?: unknown }) {
      await admin(principal,"platform.merchant.read");
      const page=await repository.listStoreApplications(principal.accountId,normalizeStoreGovernanceQueueQuery(query,principal.accountId));
      return { items:page.items,has_more:Boolean(page.nextCursor),next_cursor:page.nextCursor };
    },
    async getStoreApplicationDetail(principal: IdentityPrincipal,storeId: string) {
      await admin(principal,"platform.merchant.read");const id=requireMerchantUuid(storeId,"店铺"),item=await repository.findStore(id);
      if (!item) throw merchantCatalogError("店铺申请不存在",404,"STORE_NOT_FOUND");
      const profile=typeof repository.getManufacturingProfile==="function" ? await repository.getManufacturingProfile(id) : null;
      return {
        ...item,
        manufacturing_profile:profile ? {
          status:profile.status,
          process:profile.process,
          materials:profile.materials,
          equipment:profile.equipment,
          limitations:profile.limitations,
          quality_checks:profile.quality_checks,
        } : null,
      };
    },
    async getStoreApplicationHistory(principal: IdentityPrincipal,storeId: string,query: {readonly cursor?:unknown;readonly limit?:unknown}) {
      await admin(principal,"platform.merchant.read");const id=requireMerchantUuid(storeId,"店铺"),page=await repository.listStoreHistory(principal.accountId,id,normalizeStoreGovernanceHistoryQuery(query,principal.accountId,id));return { items:page.items,has_more:Boolean(page.nextCursor),next_cursor:page.nextCursor };
    },
    async updateStoreQualification(principal: IdentityPrincipal,storeId: string,body: unknown,headerKey: unknown) {
      const access=await admin(principal,"platform.merchant.read");
      const hasGovern=access.permissions.includes("*") || access.permissions.includes("platform.merchant.govern");
      const hasReview=access.permissions.includes("platform.merchant.review");
      if (!hasGovern && !hasReview) assertPermission(access,"platform.merchant.govern");
      const normalizedStoreId=requireMerchantUuid(storeId,"店铺");
      if (!hasGovern) {
        const target=await repository.findStore(normalizedStoreId);
        if (!target) throw merchantCatalogError("店铺不存在",404,"STORE_NOT_FOUND");
        if (target.status!=="pending") assertPermission(access,"platform.merchant.govern");
      }
      const input=record(body);
      const qualificationType=String(input.qualification_type || "").trim();const qualificationNumber=String(input.qualification_number || "").trim();
      const reason=String(input.reason || "").trim();const expiresAt=new Date(String(input.qualification_expires_at || ""));
      if (qualificationType.length<2 || qualificationType.length>80 || qualificationNumber.length<4 || qualificationNumber.length>120 || reason.length<4 || reason.length>500 || !Number.isFinite(expiresAt.getTime()) || expiresAt.getTime()<=Date.now()) {
        throw merchantCatalogError("请完整填写资质类型、编号、未来到期日和更新依据",400,"STORE_QUALIFICATION_INVALID");
      }
      const key=governanceKey(input,headerKey);
      const expectedRevision=input.expected_revision;
      if (expectedRevision!==undefined && (typeof expectedRevision!=="string" || !/^[a-f0-9]{64}$/u.test(expectedRevision))) throw merchantCatalogError("请重新打开店铺详情后再操作。",400,"STORE_GOVERNANCE_REVISION_REQUIRED");
      const result=await repository.updateStoreQualification({ storeId:normalizedStoreId,actorId:principal.accountId,qualificationType,qualificationNumber,expiresAt:expiresAt.toISOString(),reason,idempotencyKey:key,sourceEventKey:`store-qualification:${principal.accountId}:${key}`,...(typeof expectedRevision==="string"?{expectedRevision}:{}) });
      return { item:result.item,key:result.idempotencyKey,replayed:result.replayed };
    },
    async transitionStore(principal: IdentityPrincipal,storeId: string,body: unknown,headerKey: unknown) {
      const access=await admin(principal,"platform.merchant.read");const input=record(body);const decision=String(input.decision || "") as StoreDecision;
      if (!["approve","reject","disable","restore"].includes(decision)) throw merchantCatalogError("商家治理操作不正确",400,"STORE_GOVERNANCE_DECISION_INVALID");
      assertPermission(access,["approve","reject"].includes(decision) ? "platform.merchant.review" : "platform.merchant.govern");
      const reason=String(input.reason || "").trim();
      if (["reject","disable","restore"].includes(decision) && reason.length<4) throw merchantCatalogError("请填写至少 4 个字符的明确原因",400,"STORE_GOVERNANCE_REASON_REQUIRED");
      const key=governanceKey(input,headerKey);
      const expectedRevision=input.expected_revision;
      if (expectedRevision!==undefined && (typeof expectedRevision!=="string" || !/^[a-f0-9]{64}$/u.test(expectedRevision))) throw merchantCatalogError("请重新打开店铺详情后再操作。",400,"STORE_GOVERNANCE_REVISION_REQUIRED");
      const result=await repository.transitionStore({ storeId:requireMerchantUuid(storeId,"店铺"),actorId:principal.accountId,decision,reason,idempotencyKey:key,sourceEventKey:`store-governance:${principal.accountId}:${key}`,...(typeof expectedRevision==="string"?{expectedRevision}:{}) }, access.permissions.includes("*") || access.permissions.includes("platform.roles.manage") || access.permissions.includes("platform.merchant.review"));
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
    async listCatalogTasks(principal: IdentityPrincipal,cursor:unknown,limit: unknown) { const store=await activeStore(principal),page=await repository.listCatalogTasks(principal.accountId,store.id,normalizeCatalogTaskListQuery({cursor,limit},principal.accountId,store.id));return {items:page.items,has_more:Boolean(page.nextCursor),next_cursor:page.nextCursor}; },
    async listCatalogTaskItems(principal:IdentityPrincipal,taskId:string,cursor:unknown,limit:unknown){const store=await activeStore(principal),id=requireMerchantUuid(taskId,"目录任务"),page=await repository.listCatalogTaskItems(principal.accountId,store.id,id,normalizeCatalogTaskItemListQuery({cursor,limit},principal.accountId,store.id,id));return{items:page.items,has_more:Boolean(page.nextCursor),next_cursor:page.nextCursor};},
    async preflightCatalogTask(principal: IdentityPrincipal,body: unknown,headerKey:unknown) {
      const store=await activeStore(principal),value=record(body),key=catalogTaskKey(value,headerKey),input=normalizeCatalogTask({...value,idempotency_key:key});
      return repository.preflightProductImport(store.id,input);
    },
    async executeCatalogTask(principal: IdentityPrincipal,body: unknown,headerKey:unknown) {
      const store=await activeStore(principal),value=record(body),key=catalogTaskKey(value,headerKey),result=await repository.executeCatalogTask(store.id,principal.accountId,normalizeCatalogTask({...value,idempotency_key:key}));return{item:result.task,key:result.idempotencyKey,replayed:result.replayed};
    },
    async rollbackCatalogTask(principal: IdentityPrincipal,taskId: string,body:unknown,headerKey:unknown) { const store=await activeStore(principal),value=record(body),key=catalogTaskKey(value,headerKey),result=await repository.rollbackCatalogTask(store.id,principal.accountId,requireMerchantUuid(taskId,"目录任务"),key);return{item:result.task,key:result.idempotencyKey,replayed:result.replayed}; },
    async preflightProductImport(principal: IdentityPrincipal,body: unknown,headerKey:unknown) {
      const store=await activeStore(principal),value=record(body),key=catalogTaskKey(value,headerKey),input=normalizeCatalogTask(productImportTask({...value,idempotency_key:key})),result=await repository.preflightProductImport(store.id,input);return{...result,items:result.items.map(item=>item.payload)};
    },
    async executeProductImport(principal: IdentityPrincipal,body: unknown,headerKey:unknown) {
      const store=await activeStore(principal),value=record(body),key=catalogTaskKey(value,headerKey),result=await repository.executeCatalogTask(store.id,principal.accountId,normalizeCatalogTask(productImportTask({...value,idempotency_key:key})));
      return{item:{task:result.task,count:result.task.success_count},key:result.idempotencyKey,replayed:result.replayed};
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
