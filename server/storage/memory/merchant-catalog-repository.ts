import { createHash } from "node:crypto";
import { canonicalCraftKey } from "../../context/manufacturing-constraints.ts";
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
  type CatalogTask,
  type CatalogTaskInput,
  type CatalogTaskItemSummary,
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
function reviewRevision(value: MerchantStore): string { return createHash("sha256").update(JSON.stringify(value)).digest("hex"); }

export function createMemoryMerchantCatalogRepository(seedProducts: readonly ManagedProduct[]=[],seedCategories:readonly {readonly id:string;readonly name:string;readonly status?:"active"|"disabled";readonly allows_products?:boolean}[]=[]): MerchantCatalogRepository {
  const stores=new Map<string,MerchantStore>();const ownerStores=new Map<string,string>();const profiles=new Map<string,ManufacturingProfile>();
  const templates=new Map<string,ProductTemplate>();const events: StoreGovernanceEvent[]=[];const tasks=new Map<string,CatalogTask>();const taskItems=new Map<string,CatalogTaskItemSummary[]>(),rollbackReceipts=new Map<string,{taskId:string;fingerprint:string}>();
  const products=new Map(seedProducts.map(item=>[item.id,clone(item)]));
  const principals=new Set<string>();
  const reviewFingerprints=new Map<string,string>();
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
    async findStore(storeId) { const item=stores.get(storeId);return item ? clone({...item,review_revision:reviewRevision(item)}) : null; },
    async listStoreHistory(actorId,storeId,query) { const eligible=events.filter(item=>item.store_id===storeId&&(!query.cursor||item.created_at<query.cursor.at||(item.created_at===query.cursor.at&&item.id<query.cursor.id))).sort((left,right)=>right.created_at.localeCompare(left.created_at)||right.id.localeCompare(left.id)),page=eligible.slice(0,query.limit),items=page.map(({id,store_id,action,from_status,to_status,reason,created_at})=>({id,store_id,action,from_status,to_status,reason,created_at})),last=page.at(-1);return clone({items,nextCursor:eligible.length>query.limit&&last?encodeStoreGovernanceHistoryCursor(last.created_at,last.id,actorId,storeId):null}); },
    async updateStoreQualification(input) {
      const fingerprint=JSON.stringify(input),replay=events.find(item=>item.source_event_key===input.sourceEventKey);
      if (replay) { if(reviewFingerprints.get(input.sourceEventKey)!==fingerprint)throw merchantCatalogError("幂等键已用于其他治理操作",409,"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT");return { item:clone(storeById(replay.store_id)),idempotencyKey:input.idempotencyKey,replayed:true }; }
      if (input.expectedRevision!==undefined && input.expectedRevision!==reviewRevision(storeById(input.storeId))) throw merchantCatalogError("店铺资料已变化，请重新打开详情，核对后再操作。",409,"STORE_GOVERNANCE_REVISION_CONFLICT");
      reviewFingerprints.set(input.sourceEventKey,fingerprint);
      const current=storeById(input.storeId);const timestamp=now();const updated={ ...current,qualification_type:input.qualificationType,qualification_number:input.qualificationNumber,qualification_expires_at:input.expiresAt,qualification_verified_at:timestamp,qualification_updated_by:input.actorId,updated_at:timestamp };
      stores.set(input.storeId,updated);events.unshift({ id:crypto.randomUUID(),store_id:input.storeId,actor_id:input.actorId,action:"qualification_update",from_status:current.status,to_status:current.status,reason:input.reason,source_event_key:input.sourceEventKey,metadata:{},created_at:timestamp });return { item:clone(updated),idempotencyKey:input.idempotencyKey,replayed:false };
    },
    async transitionStore(input) {
      const fingerprint=JSON.stringify(input),replay=events.find(item=>item.source_event_key===input.sourceEventKey);if (replay) { if(reviewFingerprints.get(input.sourceEventKey)!==fingerprint)throw merchantCatalogError("幂等键已用于其他治理操作",409,"STORE_GOVERNANCE_IDEMPOTENCY_CONFLICT");return { item:clone(storeById(replay.store_id)),idempotencyKey:input.idempotencyKey,replayed:true }; }
      const current=storeById(input.storeId);const expected={ approve:"pending",reject:"pending",disable:"active",restore:"disabled" }[input.decision];
      if (input.expectedRevision!==undefined && input.expectedRevision!==reviewRevision(current)) throw merchantCatalogError("店铺资料已变化，请重新打开详情，核对后再操作。",409,"STORE_GOVERNANCE_REVISION_CONFLICT");
      if (current.status!==expected) throw merchantCatalogError("店铺状态已变化",409,"STORE_GOVERNANCE_STATE_CONFLICT");
      if (["approve","restore"].includes(input.decision) && !["current","expiring"].includes(qualificationState(current))) throw merchantCatalogError("店铺资质无效",409,"STORE_QUALIFICATION_REQUIRED");
      const status=input.decision==="approve" || input.decision==="restore" ? "active" : input.decision==="disable" ? "disabled" : "rejected";const timestamp=now();
      const updated: MerchantStore={ ...current,status,rejection_reason:input.decision==="reject" ? input.reason : null,suspension_reason:input.decision==="disable" ? input.reason : null,reviewed_at:["approve","reject"].includes(input.decision) ? timestamp : current.reviewed_at,reviewed_by:input.actorId,updated_at:timestamp };
      stores.set(input.storeId,updated);reviewFingerprints.set(input.sourceEventKey,fingerprint);events.unshift({ id:crypto.randomUUID(),store_id:input.storeId,actor_id:input.actorId,action:input.decision,from_status:current.status,to_status:status,reason:input.reason,source_event_key:input.sourceEventKey,metadata:{},created_at:timestamp });return { item:clone(updated),idempotencyKey:input.idempotencyKey,replayed:false };
    },
    async updateStoreProfile(storeId,ownerId,patch) { const current=storeById(storeId);if (current.owner_id!==ownerId || current.status!=="active") throw merchantCatalogError("店铺不可编辑",409,"STORE_PROFILE_CONFLICT");const updated={ ...current,...patch,updated_at:now() };stores.set(storeId,updated);return clone(updated); },
    async getManufacturingProfile(storeId) { return clone(profiles.get(storeId) || null); },
    async saveManufacturingProfile(storeId,input) {
      const current=profiles.get(storeId);const timestamp=now();const saved: ManufacturingProfile={ id:current?.id || crypto.randomUUID(),store_id:storeId,...clone(input),version:(current?.version || 0)+1,created_at:current?.created_at || timestamp,updated_at:timestamp };
      const savedProcessKeys = new Set(saved.process.map(canonicalCraftKey));
      profiles.set(storeId,saved);let deactivated=0;for (const [key,item] of templates) if (item.store_id===storeId && item.status==="active" && (item.manufacturing_rules.allowed_processes.some(value=>!saved.process.includes(value) && !savedProcessKeys.has(canonicalCraftKey(value))) || item.manufacturing_rules.required_materials.some(value=>!saved.materials.includes(value)))) { templates.set(key,{ ...item,status:"draft",version:item.version+1,updated_at:timestamp });deactivated+=1; }
      return { profile:clone(saved),templatesDeactivated:deactivated };
    },
    async getProductTemplateContext(storeId,productId) { const product=products.get(productId);if (!product || product.store_id!==storeId) return null;const manufacturingProfile=profiles.get(storeId) || null;const productTemplate=templates.get(`${storeId}:${productId}`) || null;return clone({ product,template:productTemplate,manufacturingProfile,manufacturingBinding:evaluateManufacturingBinding(product,manufacturingProfile,productTemplate) }); },
    async saveProductTemplate(storeId,productId,input) {
      const product=products.get(productId);if (!product || product.store_id!==storeId) throw merchantCatalogError("商品不存在",404,"MERCHANT_PRODUCT_NOT_FOUND");const key=`${storeId}:${productId}`;const current=templates.get(key);const timestamp=now();const saved: ProductTemplate={ id:current?.id || crypto.randomUUID(),store_id:storeId,product_id:productId,template_key:`merchant-product:${productId}`,category:product.category,...clone(input),version:(current?.version || 0)+1,created_at:current?.created_at || timestamp,updated_at:timestamp };templates.set(key,saved);const manufacturingProfile=profiles.get(storeId) || null;return clone({ product,template:saved,manufacturingProfile,manufacturingBinding:evaluateManufacturingBinding(product,manufacturingProfile,saved) });
    },
    async listCatalogTasks(actorId,storeId,query) { const eligible=[...new Map([...tasks.values()].map(item=>[item.id,item])).values()].filter(item=>item.store_id===storeId&&(!query.cursor||item.created_at<query.cursor.at||(item.created_at===query.cursor.at&&item.id<query.cursor.id))).sort((left,right)=>right.created_at.localeCompare(left.created_at)||right.id.localeCompare(left.id)),page=eligible.slice(0,query.limit),items=page.map(({id,deployment_scope,task_type,status,item_count,success_count,failure_count,created_at,updated_at})=>({id,deployment_scope,task_type,status,item_count,success_count,failure_count,created_at,updated_at})),last=page.at(-1);return clone({items,nextCursor:eligible.length>query.limit&&last?encodeCatalogTaskCursor(last.created_at,last.id,actorId,storeId):null}); },
    async listCatalogTaskItems(actorId,storeId,taskId,query) { const current=tasks.get(taskId);if(!current||current.store_id!==storeId)throw merchantCatalogError("目录任务不存在",404,"CATALOG_TASK_NOT_FOUND");const eligible=(taskItems.get(taskId)||[]).filter(item=>!query.cursor||(item.source_row??0)>query.cursor.sourceRow||((item.source_row??0)===query.cursor.sourceRow&&item.id>query.cursor.id)).sort((left,right)=>(left.source_row??0)-(right.source_row??0)||left.id.localeCompare(right.id)),page=eligible.slice(0,query.limit),last=page.at(-1);return clone({items:page,nextCursor:eligible.length>query.limit&&last?.source_row?encodeCatalogTaskItemCursor(last.source_row,last.id,actorId,storeId,taskId):null}); },
    async preflightProductImport(_storeId,input) {
      const active=seedCategories.filter(item=>item.status!=="disabled"&&item.allows_products!==false),items:CatalogTaskInput["items"][number][]=[],errors:Array<{source_row:number;code:string;message:string}>=[];
      input.items.forEach((item,index)=>{const row=item.source_row??index+1,payload=item.payload,category=payload.category_id?active.find(candidate=>candidate.id===String(payload.category_id)):active.filter(candidate=>candidate.name===String(payload.category??"").trim()).length===1?active.find(candidate=>candidate.name===String(payload.category??"").trim()):undefined,name=String(payload.name??"").trim();if(!category||name.length<2){errors.push({source_row:row,code:!category?"PRODUCT_IMPORT_CATEGORY_NOT_ACTIVE":"PRODUCT_IMPORT_ROW_INVALID",message:!category?`第 ${row} 行平台分类不存在、已停用或不唯一`:`第 ${row} 行商品名称无效`});return;}items.push({...item,source_row:row,target_type:"product",target_id:null,payload:{...payload,name,category:category.name,category_id:category.id,status:payload.status==="pending_review"?"pending_review":"draft"}});});
      const normalized:{task_type:"product_import";deployment_scope:CatalogTaskInput["deployment_scope"];idempotency_key:string;items:CatalogTaskInput["items"]}={...input,task_type:"product_import",items};return{valid:errors.length===0,checked_at:now(),task_type:"product_import",deployment_scope:input.deployment_scope,item_count:input.items.length,fingerprint:errors.length?null:catalogTaskFingerprint(normalized),items,errors};
    },
    async executeCatalogTask(storeId,actorId,input) {
      assertCatalogTaskExecutionSupported(input);
      const receiptKey=`${storeId}:${input.idempotency_key}`;const fingerprint=catalogTaskFingerprint(input);const existing=tasks.get(receiptKey);
      if (existing) { if (existing.request_fingerprint!==fingerprint) throw merchantCatalogError("幂等键冲突",409,"CATALOG_TASK_IDEMPOTENCY_CONFLICT");return {task:clone({id:existing.id,deployment_scope:existing.deployment_scope,task_type:existing.task_type,status:existing.status,item_count:existing.item_count,success_count:existing.success_count,failure_count:existing.failure_count,created_at:existing.created_at,updated_at:existing.updated_at}),idempotencyKey:input.idempotency_key,replayed:true}; }
      const timestamp=now();const item: CatalogTask={ id:crypto.randomUUID(),store_id:storeId,created_by:actorId,deployment_scope:input.deployment_scope,task_type:input.task_type,status:"completed",idempotency_key:input.idempotency_key,request_fingerprint:fingerprint,item_count:input.items.length,success_count:input.items.length,failure_count:0,result:{ count:input.items.length,preview:input.deployment_scope==="preview" },created_at:timestamp,updated_at:timestamp };
      const summaries=input.items.map((candidate,index):CatalogTaskItemSummary=>({id:crypto.randomUUID(),source_row:candidate.source_row??index+1,target_type:candidate.target_type,target_id:candidate.target_id,status:"succeeded",error_code:null,error_message:null,created_at:timestamp,updated_at:timestamp}));taskItems.set(item.id,summaries);tasks.set(receiptKey,item);tasks.set(item.id,item);return {task:clone({id:item.id,deployment_scope:item.deployment_scope,task_type:item.task_type,status:item.status,item_count:item.item_count,success_count:item.success_count,failure_count:item.failure_count,created_at:item.created_at,updated_at:item.updated_at}),idempotencyKey:input.idempotency_key,replayed:false};
    },
    async rollbackCatalogTask(storeId,_actorId,taskId,idempotencyKey) { const current=tasks.get(taskId);if (!current || current.store_id!==storeId) throw merchantCatalogError("目录任务不存在",404,"CATALOG_TASK_NOT_FOUND");assertCatalogTaskWriteSupported(current.task_type);const receiptKey=`${storeId}:${idempotencyKey}`,receipt=rollbackReceipts.get(receiptKey),fingerprint=catalogTaskRollbackFingerprint(storeId,taskId);if(receipt&&(receipt.taskId!==taskId||receipt.fingerprint!==fingerprint))throw merchantCatalogError("回滚幂等键已用于其他目录任务",409,"CATALOG_TASK_ROLLBACK_IDEMPOTENCY_CONFLICT");if(current.status==="rolled_back"){if(!receipt)throw merchantCatalogError("目录任务回滚回执不匹配",409,"CATALOG_TASK_ROLLBACK_RECEIPT_CONFLICT");return{task:clone({id:current.id,deployment_scope:current.deployment_scope,task_type:current.task_type,status:current.status,item_count:current.item_count,success_count:current.success_count,failure_count:current.failure_count,created_at:current.created_at,updated_at:current.updated_at}),idempotencyKey,replayed:true};}const updated={ ...current,status:"rolled_back" as const,updated_at:now() };rollbackReceipts.set(receiptKey,{taskId,fingerprint});tasks.set(taskId,updated);tasks.set(`${storeId}:${current.idempotency_key}`,updated);return{task:clone({id:updated.id,deployment_scope:updated.deployment_scope,task_type:updated.task_type,status:updated.status,item_count:updated.item_count,success_count:updated.success_count,failure_count:updated.failure_count,created_at:updated.created_at,updated_at:updated.updated_at}),idempotencyKey,replayed:false}; },
  };
}
