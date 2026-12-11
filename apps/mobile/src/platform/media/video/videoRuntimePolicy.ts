import candidate from "../../../../config/video-main-candidate.json";

const PRODUCTION_API_BASE_URL = "https://api.fcztcx.com/app-api";

/** Admits both ADR-0017 production store release and ADR-0016 staging internal builds on iOS/Android only. */
export function videoRuntimeAllowed(platform: string, apiBaseUrl: string | null): boolean {
  if (platform !== "ios" && platform !== "android") return false;
  if (apiBaseUrl === PRODUCTION_API_BASE_URL) return true;
  return apiBaseUrl === candidate.apiBaseUrl
    && candidate.id === "feed-video-internal-20261206-v1" && candidate.productionEligible === false;
}
