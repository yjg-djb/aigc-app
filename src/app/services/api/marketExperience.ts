import { apiRequest } from "./client";
import type {
  AdminMarketExperienceVersion,
  MarketExperienceAuditEvent,
  MarketExperienceDraftInput,
  PublicMarketExperience,
} from "./types";

export function getPublicMarketExperience(cursor?: string | null,limit=50): Promise<PublicMarketExperience> {
  const params=new URLSearchParams({ limit:String(Math.min(50,Math.max(1,limit))) });
  if (cursor) params.set("cursor",cursor);
  return apiRequest<PublicMarketExperience>(`/api/market/experience?${params.toString()}`);
}

export function listAdminMarketExperience(): Promise<{ items:AdminMarketExperienceVersion[];events:MarketExperienceAuditEvent[] }> {
  return apiRequest("/api/admin/market-experience");
}

export function saveMarketExperienceDraft(input:MarketExperienceDraftInput):Promise<AdminMarketExperienceVersion> {
  return apiRequest("/api/admin/market-experience",{ method:"POST",body:JSON.stringify(input) });
}

export function transitionMarketExperienceVersion(
  versionId:string,
  action:"publish"|"withdraw"|"restore",
  reason:string,
  idempotencyKey:string=crypto.randomUUID(),
):Promise<{id:string;action:string}> {
  return apiRequest(`/api/admin/market-experience/${encodeURIComponent(versionId)}/transition`,{
    method:"POST",body:JSON.stringify({ action,reason,idempotency_key:idempotencyKey }),
  });
}
