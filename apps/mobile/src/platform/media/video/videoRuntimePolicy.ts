import candidate from "../../../../config/video-main-candidate.json";

/** The deadline blocks NEW builds. Installed internal builds still need device evidence;
 * a device clock is not a release gate and does not disable a video halfway through playback. */
export function videoRuntimeAllowed(platform: string, apiBaseUrl: string | null): boolean {
  return (platform === "ios" || platform === "android") && apiBaseUrl === candidate.apiBaseUrl
    && candidate.id === "feed-video-internal-20261109-v1" && candidate.productionEligible === false;
}
