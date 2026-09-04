import { apiRequestWithMetadata } from "../../services/httpClient";
import { requirePublicPageLimit,requirePublicRead,type PublicReadEvidence } from "../public-read/presentation";
import type { DiscoverySearchPage,DiscoverySearchType } from "./types";

export type PublicSearchPresentationRead={
  readonly value:DiscoverySearchPage;
  readonly evidence:PublicReadEvidence<"optional","public-search">;
};

export async function searchDiscovery(input: {
  query:string;
  type?:DiscoverySearchType;
  cursor?:string | null;
  limit?:number;
}):Promise<PublicSearchPresentationRead>{
  const limit=requirePublicPageLimit(input.limit??12,20,"PUBLIC_SEARCH_PAGE_SIZE_INVALID","公开搜索");
  const parameters = new URLSearchParams({
    q:input.query,type:input.type || "all",limit:String(limit),
  });
  if (input.cursor) parameters.set("cursor",input.cursor);
  const response=await apiRequestWithMetadata<DiscoverySearchPage>(`/api/search?${parameters.toString()}`);
  return requirePublicRead(response,{
    auth:"optional",scope:"public-search",
    invalidCode:"PUBLIC_SEARCH_PRESENTATION_METADATA_INVALID",
    invalidMessage:"公开搜索展示读取缺少可验证的 HTTP 200 / Request ID",
  });
}
