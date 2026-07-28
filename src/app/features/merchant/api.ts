import { apiRequest } from "../../services/httpClient";
import type { MerchantStore, StoreApplication, StoreApplicationInput, StoreApplicationStatus } from "./types";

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

export async function reviewStoreApplication(storeId: string, decision: "approve" | "reject", reason?: string): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}`, {
    method: "PATCH",
    body: JSON.stringify({ decision, reason }),
  });
}
