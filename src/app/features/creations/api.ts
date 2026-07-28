import { apiRequest } from "../../services/httpClient";

export async function saveCreation(payload: unknown): Promise<void> {
  await apiRequest("/api/creations", { method: "POST", body: JSON.stringify({ payload }) });
}

export async function listCreations<T>(): Promise<T[]> {
  const response = await apiRequest<{ items: Array<{ payload: T }> }>("/api/creations");
  return response.items.map(item => item.payload).filter(Boolean);
}
