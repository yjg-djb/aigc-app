import { apiRequest } from "./client";
import type { NotificationPage,NotificationPreferences } from "./types";

export function listNotifications(input:{ category?:string;cursor?:string | null;limit?:number }={}):Promise<NotificationPage> {
  const params=new URLSearchParams({ limit:String(input.limit ?? 20) });
  if (input.category && input.category !== "all") params.set("category",input.category);
  if (input.cursor) params.set("cursor",input.cursor);
  return apiRequest<NotificationPage>(`/api/notifications?${params.toString()}`);
}

export function markNotificationsRead(ids?:string[]):Promise<{ updated_count:number }> {
  return apiRequest<{ updated_count:number }>("/api/notifications/read",{ method:"PATCH",body:JSON.stringify({ ids }) });
}

export function getNotificationPreferences():Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/api/notifications/preferences");
}

export function updateNotificationPreferences(preferences:NotificationPreferences):Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/api/notifications/preferences",{ method:"PATCH",body:JSON.stringify(preferences) });
}
