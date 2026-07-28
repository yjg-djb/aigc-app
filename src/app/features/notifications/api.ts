import { apiRequest } from "../../services/httpClient";
import type { ApiNotification } from "./types";

export async function listNotifications(): Promise<ApiNotification[]> {
  return (await apiRequest<{ items: ApiNotification[] }>("/api/notifications")).items;
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await apiRequest("/api/notifications/read", { method: "PATCH", body: JSON.stringify({ ids }) });
}
