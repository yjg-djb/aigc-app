import candidate from "../../../../config/voice-main-candidate.json";

/** The deadline blocks NEW builds (ADR-0014). Installed internal builds still need device evidence;
 * a device clock is not a release gate and does not stop a recognition halfway through. */
export function voiceRuntimeAllowed(platform: string, apiBaseUrl: string | null): boolean {
  return (platform === "ios" || platform === "android") && apiBaseUrl === candidate.apiBaseUrl
    && candidate.id === "voice-input-internal-20261206-v1" && candidate.productionEligible === false
    && candidate.autoSubmit === false && candidate.storesAudio === false;
}
