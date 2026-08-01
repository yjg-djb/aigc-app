import { apiRequest } from "../../services/httpClient";
import type { ApiNotification, NotificationPreferences } from "./types";

export async function listNotifications(): Promise<ApiNotification[]> {
  return (await apiRequest<{ items: ApiNotification[] }>("/api/notifications")).items;
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await apiRequest("/api/notifications/read", { method: "PATCH", body: JSON.stringify({ ids }) });
}

export async function getNotificationPreferences(): Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/api/notifications/preferences");
}

export async function setNotificationPreferences(input:NotificationPreferences): Promise<NotificationPreferences> {
  return apiRequest<NotificationPreferences>("/api/notifications/preferences",{method:"PATCH",body:JSON.stringify(input)});
}
