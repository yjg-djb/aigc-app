import { apiRequest,apiRequestWithMetadata } from "../../services/httpClient";
import type { NotificationPage, NotificationPreferences, NotificationReadResult } from "./types";

export async function listNotifications(options:Readonly<{cursor?:string;limit?:number}>={}): Promise<NotificationPage> {
  const params=new URLSearchParams();
  if(options.cursor)params.set("cursor",options.cursor);
  if(options.limit!==undefined)params.set("limit",String(options.limit));
  return apiRequest<NotificationPage>(`/api/notifications${params.size?`?${params}`:""}`);
}

export async function markNotificationsRead(ids:readonly string[], idempotencyKey=crypto.randomUUID()): Promise<NotificationReadResult> {
  const response=await apiRequestWithMetadata<NotificationReadResult>("/api/notifications/read",{method:"PATCH",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({ids,idempotency_key:idempotencyKey})});
  if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null)throw new Error("通知已读回执校验失败，请刷新权威状态后重试");
  return response.data;
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/api/notifications/preferences");
}

export async function setNotificationPreferences(input:Omit<NotificationPreferences,"version"|"updated_at">, expectedVersion:number, idempotencyKey=crypto.randomUUID()): Promise<NotificationPreferences> {
  const response=await apiRequestWithMetadata<NotificationPreferences>("/api/notifications/preferences",{method:"PATCH",headers:{"Idempotency-Key":idempotencyKey},body:JSON.stringify({...input,expected_version:expectedVersion,idempotency_key:idempotencyKey})});
  if(response.idempotencyKey!==idempotencyKey||response.idempotencyReplayed===null)throw new Error("通知偏好回执校验失败，请刷新权威状态后重试");
  return response.data;
}
