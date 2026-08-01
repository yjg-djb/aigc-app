import { apiRequest } from "./client";
import type { ContentModerationEvent, ContentReportCategory, ContentReportReceipt, ContentResourceType, ContentSafetyCase, ContentSafetyQueue, PlatformQueuePage } from "./types";

export async function listContentSafetyCases(
  queue: ContentSafetyQueue,
  resourceType: ContentResourceType | "all" = "all",
  options: { cursor?:string | null;limit?:number } = {},
): Promise<PlatformQueuePage<ContentSafetyCase>> {
  const params=new URLSearchParams({ queue,type:resourceType,limit:String(options.limit ?? 20) });
  if (options.cursor) params.set("cursor",options.cursor);
  return apiRequest<PlatformQueuePage<ContentSafetyCase>>(`/api/admin/content-cases?${params.toString()}`);
}

export async function listContentSafetyCaseEvents(
  resourceType: ContentResourceType,
  resourceId: string,
  options: { cursor?:string | null;limit?:number } = {},
): Promise<PlatformQueuePage<ContentModerationEvent>> {
  const params=new URLSearchParams({ limit:String(options.limit ?? 20) });
  if (options.cursor) params.set("cursor",options.cursor);
  return apiRequest<PlatformQueuePage<ContentModerationEvent>>(`/api/admin/content-cases/${resourceType}/${encodeURIComponent(resourceId)}/events?${params.toString()}`);
}

export function moderateContentCase(
  resourceType: ContentResourceType,
  resourceId: string,
  input: { action:"start_review" | "hide" | "dismiss" | "restore" | "appeal_reject"; reason:string; report_id?:string | null; appeal_id?:string | null },
  idempotencyKey: string = crypto.randomUUID(),
): Promise<ContentSafetyCase> {
  return apiRequest<ContentSafetyCase>(`/api/admin/content-cases/${resourceType}/${encodeURIComponent(resourceId)}`, { method:"PATCH",body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }) });
}

export function submitContentReport(input: { resource_type:ContentResourceType; resource_id:string; category:ContentReportCategory; details:string }, idempotencyKey: string = crypto.randomUUID()) {
  return apiRequest<ContentReportReceipt>("/api/content/reports",{ method:"POST",body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }) });
}

export function submitContentAppeal(input: { resource_type:ContentResourceType; resource_id:string; reason:string }, idempotencyKey: string = crypto.randomUUID()) {
  return apiRequest("/api/content/appeals",{ method:"POST",body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }) });
}
