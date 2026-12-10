import { apiRequest,apiRequestWithMetadata } from "../../services/httpClient";
import type {
  ManufacturingProfile,
  MerchantCatalogTask,
  MerchantCatalogTaskItemPage,
  MerchantCatalogTaskPage,
  MerchantStore,
  ProductTemplateContext,
  StoreApplication,
  StoreApplicationInput,
  StoreGovernancePage,
  StoreGovernanceQueueItem,
  StoreGovernanceQueueStatus,
  StoreGovernanceEvent,
  StoreQualificationFilter,
  StoreQualificationInput,
} from "./types";

export async function getMerchantStore(): Promise<MerchantStore | null> {
  return (await apiRequest<{ store: MerchantStore | null }>("/api/merchant/store")).store;
}

export async function getStoreApplication(): Promise<StoreApplication | null> {
  return (await apiRequest<{ store: StoreApplication | null }>("/api/store-application")).store;
}

export async function submitStoreApplication(input: StoreApplicationInput): Promise<StoreApplication> {
  return apiRequest<StoreApplication>("/api/store-application", { method: "POST", body: JSON.stringify(input) });
}

export async function listStoreApplications(input:{status:StoreGovernanceQueueStatus;qualification?:Exclude<StoreQualificationFilter,"all">;cursor?:string;limit?:number}):Promise<StoreGovernancePage<StoreGovernanceQueueItem>> {
  const query=new URLSearchParams({status:input.status,limit:String(input.limit??20)});if(input.qualification)query.set("qualification",input.qualification);if(input.cursor)query.set("cursor",input.cursor);
  return apiRequest(`/api/admin/store-applications?${query.toString()}`);
}

export async function reviewStoreApplication(storeId: string, decision: "approve" | "reject" | "disable" | "restore", reason: string|undefined,idempotencyKey: string,expectedRevision: string): Promise<StoreApplication> {
  const result=await apiRequestWithMetadata<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",headers:{ "Idempotency-Key":idempotencyKey },body:JSON.stringify({ decision,reason,idempotency_key:idempotencyKey,expected_revision:expectedRevision }),
  });
  if (result.idempotencyKey!==idempotencyKey || result.idempotencyReplayed===null) throw new Error("店铺治理幂等回执无效，请使用同一意图重试");
  return result.data;
}

export async function getStoreGovernanceDetail(storeId: string): Promise<StoreApplication> {
  const item=await apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`);
  if (typeof item.review_revision!=="string" || !/^[a-f0-9]{64}$/u.test(item.review_revision)) throw new Error("店铺详情版本缺失，请重新读取详情。");
  return item;
}

export async function listStoreGovernanceHistory(storeId:string,input:{cursor?:string;limit?:number}={}):Promise<StoreGovernancePage<StoreGovernanceEvent>> {
  const query=new URLSearchParams({limit:String(input.limit??20)});if(input.cursor)query.set("cursor",input.cursor);
  return apiRequest(`/api/admin/store-applications/${encodeURIComponent(storeId)}/history?${query.toString()}`);
}

export async function listActiveStoreOptions(): Promise<{ items: { id: string; name: string }[] }> {
  return apiRequest<{ items: { id: string; name: string }[] }>("/api/admin/store-options");
}

export async function updateStoreQualification(storeId: string,input: StoreQualificationInput,idempotencyKey: string,expectedRevision: string): Promise<StoreApplication> {
  const result=await apiRequestWithMetadata<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}/qualification`,{
    method:"PATCH",headers:{ "Idempotency-Key":idempotencyKey },body:JSON.stringify({ ...input,idempotency_key:idempotencyKey,expected_revision:expectedRevision }),
  });
  if (result.idempotencyKey!==idempotencyKey || result.idempotencyReplayed===null) throw new Error("店铺资质幂等回执无效，请使用同一意图重试");
  return result.data;
}

export async function updateMerchantStore(input: Pick<MerchantStore,"name" | "description" | "logo_url" | "return_address">): Promise<MerchantStore> {
  return (await apiRequest<{ store:MerchantStore }>("/api/merchant/store",{ method:"PATCH",body:JSON.stringify(input) })).store;
}

export async function getManufacturingProfile(): Promise<ManufacturingProfile | null> {
  return (await apiRequest<{ profile:ManufacturingProfile | null }>("/api/merchant/manufacturing-profile")).profile;
}

export async function saveManufacturingProfile(input: Omit<ManufacturingProfile,"id" | "store_id" | "version" | "created_at" | "updated_at">): Promise<{ profile:ManufacturingProfile;templatesDeactivated:number }> {
  return apiRequest("/api/merchant/manufacturing-profile",{ method:"PUT",body:JSON.stringify(input) });
}

export async function getProductTemplate(productId: string): Promise<ProductTemplateContext> {
  return apiRequest(`/api/merchant/products/${encodeURIComponent(productId)}/template`);
}

export async function saveProductTemplate(productId: string,input: Record<string,unknown>): Promise<ProductTemplateContext> {
  return apiRequest(`/api/merchant/products/${encodeURIComponent(productId)}/template`,{ method:"PUT",body:JSON.stringify(input) });
}

export async function listMerchantCatalogTasks(options:{cursor?:string;limit?:number}={}): Promise<MerchantCatalogTaskPage> {
  const query=new URLSearchParams({limit:String(options.limit??20)});if(options.cursor)query.set("cursor",options.cursor);return apiRequest(`/api/merchant/catalog-tasks?${query.toString()}`);
}

export async function listMerchantCatalogTaskItems(taskId:string,options:{cursor?:string;limit?:number}={}):Promise<MerchantCatalogTaskItemPage>{
  const query=new URLSearchParams({limit:String(options.limit??20)});if(options.cursor)query.set("cursor",options.cursor);return apiRequest(`/api/merchant/catalog-tasks/${encodeURIComponent(taskId)}/items?${query.toString()}`);
}

export async function rollbackMerchantCatalogTask(taskId:string,idempotencyKey:string):Promise<MerchantCatalogTask>{
  const response=await apiRequestWithMetadata<MerchantCatalogTask>(`/api/merchant/catalog-tasks/${encodeURIComponent(taskId)}/rollback`,{method:"POST",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({idempotency_key:idempotencyKey})});if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null)throw new Error("目录任务回滚幂等回执无效，请使用同一意图重试");return response.data;
}
