import { apiRequestWithMetadata } from "../../services/httpClient";
import { requirePublicPageLimit,requirePublicRead,type PublicReadEvidence } from "../public-read/presentation";
import type { PublicMarketExperience } from "./types";

export type PublicMarketExperiencePresentationRead={
  readonly value:PublicMarketExperience;
  readonly evidence:PublicReadEvidence<"none","public-market-experience">;
};

export async function getPublicMarketExperience(
  cursor?: string | null,
  limit = 50,
):Promise<PublicMarketExperiencePresentationRead>{
  const pageLimit=requirePublicPageLimit(limit,50,"PUBLIC_MARKET_EXPERIENCE_PAGE_SIZE_INVALID","公开市场栏目");
  const parameters = new URLSearchParams({ limit:String(pageLimit) });
  if (cursor) parameters.set("cursor",cursor);
  const response=await apiRequestWithMetadata<PublicMarketExperience>(`/api/market/experience?${parameters.toString()}`);
  return requirePublicRead(response,{
    auth:"none",scope:"public-market-experience",
    invalidCode:"PUBLIC_MARKET_EXPERIENCE_PRESENTATION_METADATA_INVALID",
    invalidMessage:"公开市场栏目展示读取缺少可验证的 HTTP 200 / Request ID",
  });
}
