import { apiRequest } from "./client";
import type { StoreApplication, StoreQualificationInput } from "./types";

export function updateStoreQualification(
  storeId: string,
  input: StoreQualificationInput,
  idempotencyKey: string = crypto.randomUUID(),
): Promise<StoreApplication> {
  return apiRequest<StoreApplication>(`/api/admin/store-applications/${encodeURIComponent(storeId)}/qualification`, {
    method:"PATCH",
    body:JSON.stringify({ ...input, idempotency_key:idempotencyKey }),
  });
}
