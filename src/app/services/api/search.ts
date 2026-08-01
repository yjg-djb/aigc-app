import { apiRequest } from "./client";
import type {
  DiscoverySearchPage,
  DiscoverySearchType,
  SearchHistoryItem,
} from "./types";

export function searchDiscovery(input:{
  query:string;
  type?:DiscoverySearchType;
  cursor?:string | null;
  limit?:number;
}):Promise<DiscoverySearchPage> {
  const params=new URLSearchParams({
    q:input.query,
    type:input.type || "all",
    limit:String(input.limit ?? 12),
  });
  if (input.cursor) params.set("cursor",input.cursor);
  return apiRequest<DiscoverySearchPage>(`/api/search?${params.toString()}`);
}

export function listSearchHistory():Promise<{ items:SearchHistoryItem[] }> {
  return apiRequest<{ items:SearchHistoryItem[] }>("/api/search/history");
}

export function recordSearchHistory(input:{
  query:string;
  type:DiscoverySearchType;
  resultCount:number;
  latencyMs:number;
  outcome:"results" | "empty" | "error";
}):Promise<{ recorded:boolean }> {
  return apiRequest<{ recorded:boolean }>("/api/search/history",{
    method:"POST",
    body:JSON.stringify({
      query:input.query,
      type:input.type,
      result_count:input.resultCount,
      latency_ms:Math.max(0,Math.round(input.latencyMs)),
      outcome:input.outcome,
    }),
  });
}

export function clearSearchHistory():Promise<{ cleared_count:number }> {
  return apiRequest<{ cleared_count:number }>("/api/search/history",{ method:"DELETE" });
}
