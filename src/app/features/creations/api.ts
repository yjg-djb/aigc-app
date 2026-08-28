import { apiRequest } from "../../services/httpClient";

export async function saveCreation(payload: unknown, key = crypto.randomUUID()): Promise<void> {
  await apiRequest("/api/creations", { method: "POST", headers: { "Idempotency-Key": key }, body: JSON.stringify({ payload, idempotency_key: key }) });
}

export async function listCreations<T>(): Promise<T[]> {
  const response = await apiRequest<{ items: Array<{ payload: T }> }>("/api/creations");
  return response.items.map(item => item.payload).filter(Boolean);
}
