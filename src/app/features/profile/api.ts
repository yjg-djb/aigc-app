import { apiRequest } from "../../services/httpClient";
import type {
  AccountCenter,
  AccountDataExport,
  AccountDeletionRequest,
  AccountPreferences,
  AccountProfile,
} from "./types";

export function getAccountCenter() {
  return apiRequest<AccountCenter>("/api/account");
}

export function updateAccountProfile(input: {
  expected_version: number;
  display_name: string;
  bio: string | null;
  avatar_url: string | null;
  idempotency_key: string;
}) {
  return apiRequest<AccountProfile>("/api/account/profile",{ method:"PATCH",body:JSON.stringify(input) });
}

export function updateAccountPreferences(input: AccountPreferences & { expected_version: number; idempotency_key: string }) {
  const body = {
    auto_save_creations:input.auto_save_creations,
    publish_public_by_default:input.publish_public_by_default,
    personalized_recommendations:input.personalized_recommendations,
    analytics_consent:input.analytics_consent,
    discoverable_profile:input.discoverable_profile,
    expected_version:input.expected_version,
    idempotency_key:input.idempotency_key,
  };
  return apiRequest<AccountPreferences>("/api/account/preferences",{ method:"PATCH",body:JSON.stringify(body) });
}

export function requestAccountDataExport(idempotencyKey: string) {
  return apiRequest<AccountDataExport>("/api/account/exports",{ method:"POST",body:JSON.stringify({ idempotency_key:idempotencyKey }) });
}

export function downloadAccountDataExport(exportId: string) {
  return apiRequest<{ filename: string; inline_data: unknown }>(`/api/account/exports/${encodeURIComponent(exportId)}/download`,{ method:"POST",body:"{}" });
}

export function requestAccountDeletion(idempotencyKey: string) {
  return apiRequest<AccountDeletionRequest>("/api/account/deletion",{ method:"POST",body:JSON.stringify({ idempotency_key:idempotencyKey }) });
}

export function cancelAccountDeletion(input: { request_id: string; expected_version: number; idempotency_key: string }) {
  return apiRequest<AccountDeletionRequest>(`/api/account/deletion/${encodeURIComponent(input.request_id)}`,{
    method:"DELETE",body:JSON.stringify({ expected_version:input.expected_version,idempotency_key:input.idempotency_key }),
  });
}
