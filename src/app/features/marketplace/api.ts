import { apiRequest } from "../../services/httpClient";
import type { PublicMarketExperience } from "./types";

export function getPublicMarketExperience(
  cursor?: string | null,
  limit = 50,
): Promise<PublicMarketExperience> {
  const parameters = new URLSearchParams({ limit:String(Math.min(50,Math.max(1,limit))) });
  if (cursor) parameters.set("cursor",cursor);
  return apiRequest<PublicMarketExperience>(`/api/market/experience?${parameters.toString()}`);
}
