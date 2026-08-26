import { apiRequest } from "../../services/httpClient";
import type { ApiAddress } from "./types";

export async function listAddresses(): Promise<ApiAddress[]> {
  return (await apiRequest<{ items: ApiAddress[] }>("/api/addresses")).items;
}

export async function createAddress(input: Omit<ApiAddress, "id">, idempotencyKey = crypto.randomUUID()): Promise<ApiAddress> {
  return apiRequest<ApiAddress>("/api/addresses", { method: "POST", headers: { "Idempotency-Key": idempotencyKey }, body: JSON.stringify({ ...input, isDefault: input.is_default }) });
}

export async function updateAddress(addressId: string, input: Omit<ApiAddress, "id">, expectedUpdatedAt: string, idempotencyKey = crypto.randomUUID()): Promise<ApiAddress> {
  return apiRequest<ApiAddress>(`/api/addresses/${encodeURIComponent(addressId)}`, { method:"PATCH",headers:{ "Idempotency-Key":idempotencyKey },body:JSON.stringify({ ...input,isDefault:input.is_default,expectedUpdatedAt }) });
}

export async function deleteAddress(addressId: string, expectedUpdatedAt: string, idempotencyKey = crypto.randomUUID()): Promise<void> {
  await apiRequest(`/api/addresses/${encodeURIComponent(addressId)}`, { method:"DELETE",headers:{ "Idempotency-Key":idempotencyKey },body:JSON.stringify({ expectedUpdatedAt }) });
}
