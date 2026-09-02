import {
  catalogTaskFingerprint,
  encodeStoreGovernanceHistoryCursor,
  encodeStoreGovernanceQueueCursor,
  evaluateManufacturingBinding,
  merchantCatalogError,
  qualificationState,
  type CatalogTask,
  type ManagedProduct,
  type ManufacturingProfile,
  type MerchantCatalogRepository,
  type MerchantStore,
  type ProductTemplate,
  type StoreGovernanceEvent,
  type StoreGovernanceQueueItem,
} from "../../context/merchant-catalog.ts";

function clone<T>(value: T): T { return structuredClone(value); }
function now(): string { return new Date().toISOString(); }

export function createMemoryMerchantCatalogRepository(seedProducts: readonly ManagedProduct[]=[]): MerchantCatalogRepository {
  const stores=new Map<string,MerchantStore>();const ownerStores=new Map<string,string>();const profiles=new Map<string,ManufacturingProfile>();
  const templates=new Map<string,ProductTemplate>();const events: StoreGovernanceEvent[]=[];const tasks=new Map<string,CatalogTask>();
  const products=new Map(seedProducts.map(item=>[item.id,clone(item)]));
  const principals=new Set<string>();
  function storeById(id: string): MerchantStore { const item=stores.get(id);if (!item) throw merchantCatalogError("店铺不存在",404,"STORE_NOT_FOUND");return item; }
  return {
    async ensurePrincipal(principal) { principals.add(principal.accountId); },
    async findOwnedStore(accountId) { const id=ownerStores.get(accountId);return id ? clone(stores.get(id) || null) : null; },
    async submitStoreApplication(accountId,input) {
      if (!principals.has(accountId)) throw merchantCatalogError("账号不存在",404,"ACCOUNT_NOT_FOUND");
      const existingId=ownerStores.get(accountId);const existing=existingId ? stores.get(existingId) : null;
      if (existing?.status==="active" || existing?.status==="pending") throw merchantCatalogError("店铺已开通或正在审核",409,"STORE_APPLICATION_CONFLICT");
      if (existing?.status==="disabled") throw merchantCatalogError("店铺已停用",403,"STORE_DISABLED");
      const timestamp=now();const item: MerchantStore={
        id:existing?.id || crypto.randomUUID(),owner_id:accountId,name:input.name,slug:existing?.slug || `store-${crypto.randomUUID().slice(0,8)}`,
        store_type:input.store_type,logo_url:input.logo_url,description:input.description,status:"pending",application:input.application,
        rejection_reason:null,suspension_reason:null,submitted_at:timestamp,reviewed_at:existing?.reviewed_at || null,reviewed_by:existing?.reviewed_by || null,
        qualification_type:existing?.qualification_type || null,qualification_number:existing?.qualification_number || null,
        qualification_expires_at:existing?.qualification_expires_at || null,qualification_verified_at:existing?.qualification_verified_at || null,
        qualification_updated_by:existing?.qualification_updated_by || null,created_at:existing?.created_at || timestamp,updated_at:timestamp,
      };stores.set(item.id,item);ownerStores.set(accountId,item.id);return clone(item);
    },
    async listStoreApplications(actorId,query) {
      const asOf=query.cursor?.asOf??now(),sortAt=(item:MerchantStore)=>query.qualification&&query.qualification!=="missing"?String(item.qualification_expires_at):item.updated_at,eligible=[...stores.values()].filter(item=>item.status===query.status&&(!query.qualification||qualificationState(item,Date.parse(asOf))===query.qualification)).filter(item=>!query.cursor||sortAt(item)<query.cursor.at||(sortAt(item)===query.cursor.at&&item.id<query.cursor.id)).sort((left,right)=>sortAt(right).localeCompare(sortAt(left))||right.id.localeCompare(left.id)),page=eligible.slice(0,query.limit),items=page.map((item):StoreGovernanceQueueItem=>({id:item.id,name:item.name,store_type:item.store_type,logo_url:item.logo_url,description:item.description,status:item.status as StoreGovernanceQueueItem["status"],application_entity_name:typeof item.application.entity_name==="string"?item.application.entity_name:null,submitted_at:item.submitted_at,qualification_type:item.qualification_type,qualification_expires_at:item.qualification_expires_at,qualification_state:qualificationState(item,Date.parse(asOf)),updated_at:item.updated_at})),last=page.at(-1);return clone({items,nextCursor:eligible.length>query.limit&&last?encodeStoreGovernanceQueueCursor(sortAt(last),last.id,asOf,actorId,query.status,query.qualification):null});
    },
    async findStore(storeId) { return clone(stores.get(storeId) || null); },
    async listStoreHistory(actorId,storeId,query) { const eligible=events.filter(item=>item.store_id===storeId&&(!query.cursor||item.created_at<query.cursor.at||(item.created_at===query.cursor.at&&item.id<query.cursor.id))).sort((left,right)=>right.created_at.localeCompare(left.created_at)||right.id.localeCompare(left.id)),page=eligible.slice(0,query.limit),items=page.map(({id,store_id,action,from_status,to_status,reason,created_at})=>({id,store_id,action,from_status,to_status,reason,created_at})),last=page.at(-1);return clone({items,nextCursor:eligible.length>query.limit&&last?encodeStoreGovernanceHistoryCursor(last.created_at,last.id,actorId,storeId):null}); },
    async updateStoreQualification(input) {
      const replay=events.find(item=>item.source_event_key===input.sourceEventKey);
      if (replay) return { item:clone(storeById(replay.store_id)),idempotencyKey:input.idempotencyKey,replayed:true };
      const current=storeById(input.storeId);const timestamp=now();const updated={ ...current,qualification_type:input.qualificationType,qualification_number:input.qualificationNumber,qualification_expires_at:input.expiresAt,qualification_verified_at:timestamp,qualification_updated_by:input.actorId,updated_at:timestamp };
      stores.set(input.storeId,updated);events.unshift({ id:crypto.randomUUID(),store_id:input.storeId,actor_id:input.actorId,action:"qualification_update",from_status:current.status,to_status:current.status,reason:input.reason,source_event_key:input.sourceEventKey,metadata:{},created_at:timestamp });return { item:clone(updated),idempotencyKey:input.idempotencyKey,replayed:false };
    },
    async transitionStore(input) {
      const replay=events.find(item=>item.source_event_key===input.sourceEventKey);if (replay) return { item:clone(storeById(replay.store_id)),idempotencyKey:input.idempotencyKey,replayed:true };
      const current=storeById(input.storeId);const expected={ approve:"pending",reject:"pending",disable:"active",restore:"disabled" }[input.decision];
      if (current.status!==expected) throw merchantCatalogError("店铺状态已变化",409,"STORE_GOVERNANCE_STATE_CONFLICT");
      if (["approve","restore"].includes(input.decision) && !["current","expiring"].includes(qualificationState(current))) throw merchantCatalogError("店铺资质无效",409,"STORE_QUALIFICATION_REQUIRED");
      const status=input.decision==="approve" || input.decision==="restore" ? "active" : input.decision==="disable" ? "disabled" : "rejected";const timestamp=now();
      const updated: MerchantStore={ ...current,status,rejection_reason:input.decision==="reject" ? input.reason : null,suspension_reason:input.decision==="disable" ? input.reason : null,reviewed_at:["approve","reject"].includes(input.decision) ? timestamp : current.reviewed_at,reviewed_by:input.actorId,updated_at:timestamp };
      stores.set(input.storeId,updated);events.unshift({ id:crypto.randomUUID(),store_id:input.storeId,actor_id:input.actorId,action:input.decision,from_status:current.status,to_status:status,reason:input.reason,source_event_key:input.sourceEventKey,metadata:{},created_at:timestamp });return { item:clone(updated),idempotencyKey:input.idempotencyKey,replayed:false };
    },
    async updateStoreProfile(storeId,ownerId,patch) { const current=storeById(storeId);if (current.owner_id!==ownerId || current.status!=="active") throw merchantCatalogError("店铺不可编辑",409,"STORE_PROFILE_CONFLICT");const updated={ ...current,...patch,updated_at:now() };stores.set(storeId,updated);return clone(updated); },
    async getManufacturingProfile(storeId) { return clone(profiles.get(storeId) || null); },
    async saveManufacturingProfile(storeId,input) {
      const current=profiles.get(storeId);const timestamp=now();const saved: ManufacturingProfile={ id:current?.id || crypto.randomUUID(),store_id:storeId,...clone(input),version:(current?.version || 0)+1,created_at:current?.created_at || timestamp,updated_at:timestamp };
      profiles.set(storeId,saved);let deactivated=0;for (const [key,item] of templates) if (item.store_id===storeId && item.status==="active" && (item.manufacturing_rules.allowed_processes.some(value=>!saved.process.includes(value)) || item.manufacturing_rules.required_materials.some(value=>!saved.materials.includes(value)))) { templates.set(key,{ ...item,status:"draft",version:item.version+1,updated_at:timestamp });deactivated+=1; }
      return { profile:clone(saved),templatesDeactivated:deactivated };
    },
    async getProductTemplateContext(storeId,productId) { const product=products.get(productId);if (!product || product.store_id!==storeId) return null;const manufacturingProfile=profiles.get(storeId) || null;const productTemplate=templates.get(`${storeId}:${productId}`) || null;return clone({ product,template:productTemplate,manufacturingProfile,manufacturingBinding:evaluateManufacturingBinding(product,manufacturingProfile,productTemplate) }); },
    async saveProductTemplate(storeId,productId,input) {
      const product=products.get(productId);if (!product || product.store_id!==storeId) throw merchantCatalogError("商品不存在",404,"MERCHANT_PRODUCT_NOT_FOUND");const key=`${storeId}:${productId}`;const current=templates.get(key);const timestamp=now();const saved: ProductTemplate={ id:current?.id || crypto.randomUUID(),store_id:storeId,product_id:productId,template_key:`merchant-product:${productId}`,category:product.category,...clone(input),version:(current?.version || 0)+1,created_at:current?.created_at || timestamp,updated_at:timestamp };templates.set(key,saved);const manufacturingProfile=profiles.get(storeId) || null;return clone({ product,template:saved,manufacturingProfile,manufacturingBinding:evaluateManufacturingBinding(product,manufacturingProfile,saved) });
    },
    async listCatalogTasks(storeId,limit) { return clone([...tasks.values()].filter(item=>item.store_id===storeId).slice(0,limit)); },
    async executeCatalogTask(storeId,actorId,input) {
      const receiptKey=`${storeId}:${input.idempotency_key}`;const fingerprint=catalogTaskFingerprint(input);const existing=tasks.get(receiptKey);
      if (existing) { if (existing.request_fingerprint!==fingerprint) throw merchantCatalogError("幂等键冲突",409,"CATALOG_TASK_IDEMPOTENCY_CONFLICT");return clone(existing); }
      const timestamp=now();const item: CatalogTask={ id:crypto.randomUUID(),store_id:storeId,created_by:actorId,deployment_scope:input.deployment_scope,task_type:input.task_type,status:"completed",idempotency_key:input.idempotency_key,request_fingerprint:fingerprint,item_count:input.items.length,success_count:input.items.length,failure_count:0,result:{ count:input.items.length,preview:input.deployment_scope==="preview" },created_at:timestamp,updated_at:timestamp };
      tasks.set(receiptKey,item);tasks.set(item.id,item);return clone(item);
    },
    async rollbackCatalogTask(storeId,taskId) { const current=tasks.get(taskId);if (!current || current.store_id!==storeId) throw merchantCatalogError("目录任务不存在",404,"CATALOG_TASK_NOT_FOUND");const updated={ ...current,status:"rolled_back" as const,updated_at:now() };tasks.set(taskId,updated);tasks.set(`${storeId}:${current.idempotency_key}`,updated);return clone(updated); },
  };
}
