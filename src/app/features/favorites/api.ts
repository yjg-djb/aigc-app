import { apiRequest } from "../../services/httpClient";
import type { ApiFavorite } from "./types";

export async function listFavorites(): Promise<ApiFavorite[]> {
  return (await apiRequest<{ items: ApiFavorite[] }>("/api/favorites")).items;
}

export async function addFavorite(productId: string): Promise<ApiFavorite> {
  return apiRequest<ApiFavorite>("/api/favorites", { method: "POST", body: JSON.stringify({ productId }) });
}

export async function removeFavorite(productId: string): Promise<void> {
  await apiRequest(`/api/favorites/${encodeURIComponent(productId)}`, { method: "DELETE" });
}
