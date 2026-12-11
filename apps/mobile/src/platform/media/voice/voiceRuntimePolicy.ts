import candidate from "../../../../config/voice-main-candidate.json";

const PRODUCTION_API_BASE_URL = "https://api.fcztcx.com/app-api";

/** Admits both ADR-0017 production store release and ADR-0016 staging internal builds without storing audio or auto-submitting. */
export function voiceRuntimeAllowed(platform: string, apiBaseUrl: string | null): boolean {
  if ((platform !== "ios" && platform !== "android") || candidate.autoSubmit !== false || candidate.storesAudio !== false) return false;
  if (apiBaseUrl === PRODUCTION_API_BASE_URL) return true;
  return apiBaseUrl === candidate.apiBaseUrl
    && candidate.id === "voice-input-internal-20261206-v1" && candidate.productionEligible === false;
}
