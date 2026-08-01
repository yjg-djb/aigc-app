import { apiRequest } from "./client";
import type {
  AccountCenter,
  AccountDataExport,
  AccountDeletionRequest,
  AccountExportDownload,
  AccountPreferences,
  AccountProfile,
} from "./types";

export function getAccountCenter():Promise<AccountCenter> {
  return apiRequest<AccountCenter>("/api/account");
}

export function getAccountPreferences():Promise<AccountPreferences> {
  return apiRequest<AccountPreferences>("/api/account/preferences");
}

export function updateAccountProfile(input:{
  expected_version:number;
  display_name:string;
  bio?:string | null;
  avatar_url?:string | null;
  avatar_object_path?:string | null;
  idempotency_key:string;
}):Promise<AccountProfile> {
  return apiRequest<AccountProfile>("/api/account/profile",{ method:"PATCH",body:JSON.stringify(input) });
}

export function updateAccountPreferences(input:AccountPreferences & { expected_version:number;idempotency_key:string }):Promise<AccountPreferences> {
  return apiRequest<AccountPreferences>("/api/account/preferences",{ method:"PATCH",body:JSON.stringify({
    expected_version:input.expected_version,
    auto_save_creations:input.auto_save_creations,
    publish_public_by_default:input.publish_public_by_default,
    personalized_recommendations:input.personalized_recommendations,
    analytics_consent:input.analytics_consent,
    discoverable_profile:input.discoverable_profile,
    idempotency_key:input.idempotency_key,
  }) });
}

export function requestAccountDataExport(idempotencyKey:string):Promise<AccountDataExport> {
  return apiRequest<AccountDataExport>("/api/account/exports",{ method:"POST",body:JSON.stringify({ idempotency_key:idempotencyKey }) });
}

export function downloadAccountDataExport(jobId:string):Promise<AccountExportDownload> {
  return apiRequest<AccountExportDownload>(`/api/account/exports/${encodeURIComponent(jobId)}/download`,{ method:"POST",body:"{}" });
}

export function requestAccountDeletion(idempotencyKey:string):Promise<AccountDeletionRequest> {
  return apiRequest<AccountDeletionRequest>("/api/account/deletion",{ method:"POST",body:JSON.stringify({ idempotency_key:idempotencyKey }) });
}

export function cancelAccountDeletion(input:{ request_id:string;expected_version:number;idempotency_key:string }):Promise<AccountDeletionRequest> {
  return apiRequest<AccountDeletionRequest>(`/api/account/deletion/${encodeURIComponent(input.request_id)}`,{
    method:"DELETE",body:JSON.stringify({ expected_version:input.expected_version,idempotency_key:input.idempotency_key }),
  });
}
