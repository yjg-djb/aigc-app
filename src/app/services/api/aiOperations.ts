import { apiRequest } from "./client";
import type {
  AlertDeliveryJobDetail,
  AlertDeliveryOperationsPage,
  AlertDeliveryStatusScope,
  AiManualTask,
  AiManualTaskAction,
  AiOperationsDashboard,
  ExperienceObservabilitySnapshot,
} from "./types";

export function getAiOperationsDashboard(): Promise<AiOperationsDashboard> {
  return apiRequest<AiOperationsDashboard>("/api/admin/operations/ai");
}

export function getExperienceObservability():Promise<ExperienceObservabilitySnapshot> {
  return apiRequest<ExperienceObservabilitySnapshot>("/api/admin/operations/experience");
}

export function listAlertDeliveryOperations(
  scope:AlertDeliveryStatusScope,
  options:{ cursor?:string | null;limit?:number }={},
):Promise<AlertDeliveryOperationsPage> {
  const params=new URLSearchParams({ scope });
  if (options.cursor) params.set("cursor",options.cursor);
  if (options.limit) params.set("limit",String(options.limit));
  return apiRequest<AlertDeliveryOperationsPage>(
    `/api/admin/operations/alert-delivery?${params.toString()}`,
  );
}

export function getAlertDeliveryJobDetail(
  jobId:string,
  options:{ cursor?:string | null;limit?:number }={},
):Promise<AlertDeliveryJobDetail> {
  const params=new URLSearchParams();
  if (options.cursor) params.set("cursor",options.cursor);
  if (options.limit) params.set("limit",String(options.limit));
  const query=params.size ? `?${params.toString()}` : "";
  return apiRequest<AlertDeliveryJobDetail>(
    `/api/admin/operations/alert-delivery/jobs/${encodeURIComponent(jobId)}${query}`,
  );
}

export function requeueAlertDeliveryJob(
  jobId:string,
  input:{ expected_updated_at:string;reason:string },
  idempotencyKey:string=crypto.randomUUID(),
) {
  return apiRequest<{
    jobId:string;
    status:"queued";
    providerCode:string;
    attemptCount:number;
    maxAttempts:number;
    availableAt:string;
    lastErrorCode:string;
    updatedAt:string;
  }>(`/api/admin/operations/alert-delivery/jobs/${encodeURIComponent(jobId)}/requeue`,{
    method:"POST",
    body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }),
  });
}

export function operateAiManualTask(
  taskId: string,
  input: { action:AiManualTaskAction;reason:string },
  idempotencyKey: string = crypto.randomUUID(),
): Promise<AiManualTask> {
  return apiRequest<AiManualTask>(`/api/admin/operations/ai/tasks/${encodeURIComponent(taskId)}`, {
    method:"PATCH",
    body:JSON.stringify({ ...input,idempotency_key:idempotencyKey }),
  });
}
