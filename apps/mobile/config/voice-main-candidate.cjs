const manifest = require('./voice-main-candidate.json');
const candidate = Object.freeze({ ...manifest });
const PRODUCTION_API_BASE_URL = 'https://api.fcztcx.com/app-api';
const productionCandidate = Object.freeze({
  ...manifest,
  id: 'voice-input-prod-20261211-v1',
  status: 'approved-production-store-release',
  productionEligible: true,
  acceptedAt: '2026-12-11T07:15:00.000Z',
  expiresAt: null,
  environments: ['production'],
  profiles: ['production-ios', 'production-android'],
  distribution: 'store',
  apiBaseUrl: PRODUCTION_API_BASE_URL,
  adr: 'docs/adr/ADR-0017-具象v1.0正式上架生产准入与双端商店构建配置.md',
});
const ID = 'voice-input-internal-20261206-v1';
const ACCEPTED = '2026-12-06T03:00:00.000Z';
const EXPIRES = '2026-12-13T03:00:00.000Z';
const fail = () => { throw new Error('VOICE_INTERNAL_CANDIDATE_DENIED'); };

function assertVoiceCandidate(value = candidate, now = Date.now()) {
  if (value.id !== ID || value.status !== 'accepted-internal-candidate-only' || value.productionEligible !== false
    || value.capabilityId !== 'system-speech-input' || value.module !== 'modules/voice' || value.nativeModuleName !== 'IdoVoiceInput'
    || value.acceptedAt !== ACCEPTED || value.expiresAt !== EXPIRES || !Number.isFinite(now)
    || now < Date.parse(ACCEPTED) || now >= Date.parse(EXPIRES)
    || JSON.stringify(value.platforms) !== '["ios","android"]'
    || JSON.stringify(value.environments) !== '["development","staging"]'
    || JSON.stringify(value.profiles) !== '["development","internal-release","internal-video-android"]'
    || value.distribution !== 'internal' || value.locale !== 'zh-CN' || value.maxListeningSeconds !== 60
    || value.finalResultOnly !== true || value.storesAudio !== false || value.autoSubmit !== false || value.thirdPartyProvider !== false
    || value.otaEnabled !== false || value.buildAuthorized !== false
    || value.bundleId !== 'com.fcztcx.mobile' || value.androidPackage !== 'com.fcztcx.mobile'
    || value.apiBaseUrl !== 'https://staging.fcztcx.com/mobile-candidate/app-api'
    || value.adr !== 'docs/adr/ADR-0016-支付宝素材视频语音内部候选第六窗口续期.md') fail();
  return value;
}

/** Validates both ADR-0017 production store builds and ADR-0016 internal staging builds. */
function voiceCandidateForBuild(env, eas, now = Date.now()) {
  if (env.MOBILE_ENV === 'production') {
    if (env.MOBILE_IOS_BUNDLE_ID !== productionCandidate.bundleId
      || env.MOBILE_ANDROID_APPLICATION_ID !== productionCandidate.androidPackage
      || env.MOBILE_APP_SCHEME !== 'fcztcx'
      || env.EXPO_PUBLIC_API_BASE_URL !== PRODUCTION_API_BASE_URL) fail();
    if (env.EAS_BUILD === 'true' && (!env.EAS_BUILD_PROFILE || !env.EAS_BUILD_PLATFORM)) fail();
    if (env.EAS_BUILD_PLATFORM && !productionCandidate.platforms.includes(env.EAS_BUILD_PLATFORM)) fail();
    if (env.EAS_BUILD_PROFILE) {
      const profile = eas.build?.[env.EAS_BUILD_PROFILE];
      if (!productionCandidate.profiles.includes(env.EAS_BUILD_PROFILE) || profile?.distribution !== 'store'
        || profile.env?.MOBILE_ENV !== 'production' || profile.env?.EXPO_PUBLIC_API_BASE_URL !== PRODUCTION_API_BASE_URL
        || profile.env?.MOBILE_IOS_BUNDLE_ID !== productionCandidate.bundleId
        || profile.env?.MOBILE_ANDROID_APPLICATION_ID !== productionCandidate.androidPackage) fail();
      if (env.EAS_BUILD_PROFILE === 'production-ios' && env.EAS_BUILD_PLATFORM !== 'ios') fail();
      if (env.EAS_BUILD_PROFILE === 'production-android' && env.EAS_BUILD_PLATFORM !== 'android') fail();
    }
    return productionCandidate;
  }
  assertVoiceCandidate(candidate, now);
  if (!candidate.environments.includes(env.MOBILE_ENV)
    || env.MOBILE_IOS_BUNDLE_ID !== candidate.bundleId || env.MOBILE_ANDROID_APPLICATION_ID !== candidate.androidPackage
    || env.MOBILE_APP_SCHEME !== 'fcztcx' || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl) fail();
  if (env.EAS_BUILD === 'true' && (!env.EAS_BUILD_PROFILE || !env.EAS_BUILD_PLATFORM)) fail();
  if (env.EAS_BUILD_PLATFORM && !candidate.platforms.includes(env.EAS_BUILD_PLATFORM)) fail();
  if (env.EAS_BUILD_PROFILE) {
    const profile = eas.build?.[env.EAS_BUILD_PROFILE];
    if (!candidate.profiles.includes(env.EAS_BUILD_PROFILE) || profile?.distribution !== 'internal'
      || profile.env?.MOBILE_ENV !== 'staging' || profile.env?.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
      || profile.env?.MOBILE_IOS_BUNDLE_ID !== candidate.bundleId || profile.env?.MOBILE_ANDROID_APPLICATION_ID !== candidate.androidPackage) fail();
    if (env.EAS_BUILD_PROFILE === 'internal-video-android' && env.EAS_BUILD_PLATFORM !== 'android') fail();
  }
  return candidate;
}
module.exports = { candidate, productionCandidate, assertVoiceCandidate, voiceCandidateForBuild };
