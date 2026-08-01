import { apiRequest } from "../../services/httpClient";
import type { ApiAddress } from "./types";

export async function listAddresses(): Promise<ApiAddress[]> {
  return (await apiRequest<{ items: ApiAddress[] }>("/api/addresses")).items;
}

export async function createAddress(input: Omit<ApiAddress, "id">): Promise<ApiAddress> {
  return apiRequest<ApiAddress>("/api/addresses", { method: "POST", body: JSON.stringify({ ...input, isDefault: input.is_default }) });
}

export async function updateAddress(addressId: string, input: Omit<ApiAddress, "id">): Promise<ApiAddress> {
  return apiRequest<ApiAddress>(`/api/addresses/${encodeURIComponent(addressId)}`, { method:"PATCH",body:JSON.stringify({ ...input,isDefault:input.is_default }) });
}

export async function deleteAddress(addressId: string): Promise<void> {
  await apiRequest(`/api/addresses/${encodeURIComponent(addressId)}`, { method:"DELETE" });
}
