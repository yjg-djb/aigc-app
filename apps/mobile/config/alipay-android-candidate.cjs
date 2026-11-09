const manifest = require('./alipay-android-candidate.json');
const candidate = Object.freeze({ ...manifest, alipay: Object.freeze({ ...manifest.alipay }) });
const fail = () => { throw new Error('ALIPAY_ANDROID_CANDIDATE_DENIED'); };
const ACCEPTED = '2026-11-09T03:00:00.000Z';

function assertAndroidCandidateManifest(value = candidate, now = Date.now()) {
  if (value.id !== 'alipay-android-internal-20261109-v1' || value.capabilityId !== 'alipay-app-sdk'
    || value.status !== 'accepted-internal-candidate-only' || value.productionEligible !== false
    || value.platform !== 'android' || value.environment !== 'staging' || value.profile !== 'internal-video-android'
    || value.distribution !== 'internal' || value.applicationId !== 'com.fcztcx.mobile' || value.loginScheme !== 'fcztcx'
    || value.modulePath !== 'modules/alipay-android' || value.acceptedAt !== ACCEPTED
    || value.adr !== 'docs/adr/ADR-0015-支付宝素材视频语音内部候选第五窗口续期.md'
    || value.expiresAt !== '2026-11-16T03:00:00.000Z' || !Number.isFinite(now)
    || now < Date.parse(ACCEPTED) || now >= Date.parse(value.expiresAt)
    || value.sdkVersion !== '15.8.42' || value.sdkArchiveSha256 !== 'a6c301708b59a3a7cda843cf02e7b3b0b44afd96819f0a18890322e9868abf28'
    || value.apiBaseUrl !== 'https://staging.fcztcx.com/mobile-candidate/app-api'
    || value.issuer !== 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867'
    || value.alipay?.appId !== '2021006197615874' || value.alipay?.sellerId !== '2088451735216282'
    || value.alipay?.notifyUrl !== `${value.apiBaseUrl}/api/payments/provider-events/alipay`) fail();
  return value;
}

function androidCandidateForBuild(env, now = Date.now()) {
  if (!env.IDO_ALIPAY_ANDROID_CANDIDATE) return null;
  assertAndroidCandidateManifest(candidate, now);
  if (env.IDO_ALIPAY_ANDROID_CANDIDATE !== candidate.id || env.EAS_BUILD_PROFILE !== candidate.profile
    || env.EAS_BUILD_PLATFORM !== 'android' || env.MOBILE_ENV !== 'staging' || env.IDO_ALIPAY_MAIN_CANDIDATE
    || env.MOBILE_ANDROID_APPLICATION_ID !== candidate.applicationId || env.MOBILE_APP_SCHEME !== candidate.loginScheme
    || env.MOBILE_DEVELOPMENT_CLIENT !== 'false' || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
    || env.EXPO_PUBLIC_OIDC_ISSUER !== candidate.issuer) fail();
  return candidate;
}

function assertAndroidCandidateExpoConfig(config, now = Date.now()) {
  assertAndroidCandidateManifest(candidate, now);
  if (config.extra?.alipayAndroidCandidate?.id !== candidate.id || config.extra.alipayAndroidCandidate.productionEligible !== false
    || config.extra?.publicRuntime?.environment !== 'staging' || config.extra.publicRuntime.developmentClientEnabled !== false
    || config.android?.package !== candidate.applicationId || config.scheme !== candidate.loginScheme
    || config.newArchEnabled !== true || config.updates?.enabled !== false
    || JSON.stringify(config.platforms) !== '["android"]') fail();
  return candidate;
}

function androidCandidateRuntimeAllowed(native, platform, apiBaseUrl, now = Date.now()) {
  try { assertAndroidCandidateManifest(candidate, now); } catch { return false; }
  return platform === 'android' && apiBaseUrl === candidate.apiBaseUrl && native?.candidateId === candidate.id
    && native.applicationId === candidate.applicationId && native.expiresAt === candidate.expiresAt;
}
module.exports = { candidate, assertAndroidCandidateManifest, androidCandidateForBuild, assertAndroidCandidateExpoConfig, androidCandidateRuntimeAllowed };
