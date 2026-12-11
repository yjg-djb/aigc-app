const candidate = require("./materials-main-candidate.json");
const PRODUCTION_API_BASE_URL = "https://api.fcztcx.com/app-api";
const productionCandidate = Object.freeze({
  ...candidate,
  id: "creation-materials-prod-20261211-v1",
  status: "approved-production-store-release",
  productionEligible: true,
  acceptedAt: "2026-12-11T07:15:00.000Z",
  expiresAt: null,
  apiBaseUrl: PRODUCTION_API_BASE_URL,
  profiles: ["production-ios", "production-android"],
  adr: "docs/adr/ADR-0017-具象v1.0正式上架生产准入与双端商店构建配置.md",
});
const versions = { "expo-image-picker": "57.0.7", "expo-file-system": "57.0.1", "expo-image-loader": "57.0.1" };
const deny = () => { throw Error("MATERIALS_INTERNAL_CANDIDATE_DENIED"); };

function assertMaterialsCandidate(value = candidate, now = Date.now()) {
  if (value.id !== "creation-materials-internal-20261206-v1" || value.status !== "accepted-internal-candidate-only"
    || value.productionEligible !== false || value.buildAuthorized !== false || value.camera !== false || value.microphone !== false || value.backgroundUpload !== false
    || value.acceptedAt !== "2026-12-06T03:00:00.000Z" || value.expiresAt !== "2026-12-13T03:00:00.000Z"
    || !Number.isFinite(now) || now < Date.parse(value.acceptedAt) || now >= Date.parse(value.expiresAt)
    || value.apiBaseUrl !== "https://staging.fcztcx.com/mobile-candidate/app-api"
    || JSON.stringify(value.platforms) !== '["ios","android"]' || JSON.stringify(value.profiles) !== '["development","internal-release","internal-video-android"]' || value.adr !== 'docs/adr/ADR-0016-支付宝素材视频语音内部候选第六窗口续期.md'
    || value.packages.length !== 3 || new Set(value.packages.map(p => p.name)).size !== 3 || value.packages.some(p => versions[p.name] !== p.version)) deny();
  return value;
}

function materialsCandidateForBuild(env, pkg, eas, now = Date.now()) {
  if (env.MOBILE_ENV === "production") {
    if (env.EXPO_PUBLIC_API_BASE_URL !== PRODUCTION_API_BASE_URL
      || env.MOBILE_IOS_BUNDLE_ID !== "com.fcztcx.mobile" || env.MOBILE_ANDROID_APPLICATION_ID !== "com.fcztcx.mobile"
      || Object.entries(versions).some(([name, version]) => pkg.dependencies?.[name] !== version)) deny();
    if (env.EAS_BUILD === "true" && (!env.EAS_BUILD_PROFILE || !env.EAS_BUILD_PLATFORM)) deny();
    if (env.EAS_BUILD_PLATFORM && !productionCandidate.platforms.includes(env.EAS_BUILD_PLATFORM)) deny();
    if (env.EAS_BUILD_PROFILE && (!productionCandidate.profiles.includes(env.EAS_BUILD_PROFILE) || eas.build?.[env.EAS_BUILD_PROFILE]?.distribution !== "store")) deny();
    return productionCandidate;
  }
  assertMaterialsCandidate(candidate, now);
  if (!["development", "staging"].includes(env.MOBILE_ENV) || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
    || env.MOBILE_IOS_BUNDLE_ID !== "com.fcztcx.mobile" || env.MOBILE_ANDROID_APPLICATION_ID !== "com.fcztcx.mobile"
    || Object.entries(versions).some(([name, version]) => pkg.dependencies?.[name] !== version)) deny();
  if (env.EAS_BUILD === "true" && (!env.EAS_BUILD_PROFILE || !env.EAS_BUILD_PLATFORM)) deny();
  if (env.EAS_BUILD_PLATFORM && !candidate.platforms.includes(env.EAS_BUILD_PLATFORM)) deny();
  if (env.EAS_BUILD_PROFILE && (!candidate.profiles.includes(env.EAS_BUILD_PROFILE) || eas.build?.[env.EAS_BUILD_PROFILE]?.distribution !== "internal")) deny();
  return candidate;
}
module.exports = { candidate, productionCandidate, assertMaterialsCandidate, materialsCandidateForBuild };
