import { apiRequest } from "../../services/httpClient";
import type {
  ManufacturingProfile,
  MerchantCatalogTask,
  MerchantStore,
  ProductTemplateContext,
  StoreApplication,
  StoreApplicationInput,
  StoreApplicationStatus,
  StoreGovernanceEvent,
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

export async function listStoreApplications(status?: StoreApplicationStatus): Promise<StoreApplication[]> {
  const query = status ? `?status=${encodeURIComponent(status)}` : "";
  return (await apiRequest<{ items: StoreApplication[] }>(`/api/admin/store-applications${query}`)).items;
}

export async function reviewStoreApplication(storeId: string, decision: "approve" | "reject" | "disable" | "restore", reason?: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason, idempotency_key:crypto.randomUUID() }),
  });
}

export async function getStoreGovernanceDetail(storeId: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`);
}

export async function listStoreGovernanceHistory(storeId: string): Promise<StoreGovernanceEvent[]> {
  return (await apiRequest<{ items:StoreGovernanceEvent[] }>(`/api/admin/store-applications/${encodeURIComponent(storeId)}/history`)).items;
}

export async function updateStoreQualification(storeId: string,input: StoreQualificationInput): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}/qualification`,{
    method:"PATCH",body:JSON.stringify({ ...input,idempotency_key:crypto.randomUUID() }),
  });
}

export async function updateMerchantStore(input: Pick<MerchantStore,"name" | "description" | "logo_url">): Promise<MerchantStore> {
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

export async function listMerchantCatalogTasks(): Promise<MerchantCatalogTask[]> {
  return (await apiRequest<{ items:MerchantCatalogTask[] }>("/api/merchant/catalog-tasks")).items;
}

export async function rollbackMerchantCatalogTask(taskId: string): Promise<MerchantCatalogTask> {
  return apiRequest(`/api/merchant/catalog-tasks/${encodeURIComponent(taskId)}/rollback`,{ method:"POST" });
}
