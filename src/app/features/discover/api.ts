import { apiRequest } from "../../services/httpClient";
import type { DiscoverySearchPage,DiscoverySearchType } from "./types";

export function searchDiscovery(input: {
  query:string;
  type?:DiscoverySearchType;
  cursor?:string | null;
  limit?:number;
}): Promise<DiscoverySearchPage> {
  const parameters = new URLSearchParams({
    q:input.query,type:input.type || "all",limit:String(input.limit ?? 12),
  });
  if (input.cursor) parameters.set("cursor",input.cursor);
  return apiRequest<DiscoverySearchPage>(`/api/search?${parameters.toString()}`);
}
