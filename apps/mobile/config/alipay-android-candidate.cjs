const manifest = require('./alipay-android-candidate.json');
const candidate = Object.freeze({ ...manifest, alipay: Object.freeze({ ...manifest.alipay }) });
const PRODUCTION_API_BASE_URL = 'https://api.fcztcx.com/app-api';
const PRODUCTION_ISSUER = 'https://api.fcztcx.com/auth/realms/ido-production';
const productionCandidate = Object.freeze({
  id: 'alipay-android-prod-20261211-v1',
  capabilityId: 'alipay-app-sdk',
  status: 'approved-production-store-release',
  productionEligible: true,
  platform: 'android',
  environment: 'production',
  profile: 'production-android',
  distribution: 'store',
  applicationId: 'com.fcztcx.mobile',
  loginScheme: 'fcztcx',
  acceptedAt: '2026-12-11T07:15:00.000Z',
  expiresAt: null,
  modulePath: 'modules/alipay-android',
  sdkVersion: '15.8.42',
  sdkArchiveSha256: 'a6c301708b59a3a7cda843cf02e7b3b0b44afd96819f0a18890322e9868abf28',
  apiBaseUrl: PRODUCTION_API_BASE_URL,
  issuer: PRODUCTION_ISSUER,
  alipay: Object.freeze({
    appId: '2021006197615874',
    sellerId: '2088451735216282',
    notifyUrl: `${PRODUCTION_API_BASE_URL}/api/payments/provider-events/alipay`,
  }),
  adr: 'docs/adr/ADR-0017-具象v1.0正式上架生产准入与双端商店构建配置.md',
});
const fail = () => { throw new Error('ALIPAY_ANDROID_CANDIDATE_DENIED'); };
const ACCEPTED = '2026-12-06T03:00:00.000Z';

function assertAndroidCandidateManifest(value = candidate, now = Date.now()) {
  if (value.id !== 'alipay-android-internal-20261206-v1' || value.capabilityId !== 'alipay-app-sdk'
    || value.status !== 'accepted-internal-candidate-only' || value.productionEligible !== false
    || value.platform !== 'android' || value.environment !== 'staging' || value.profile !== 'internal-video-android'
    || value.distribution !== 'internal' || value.applicationId !== 'com.fcztcx.mobile' || value.loginScheme !== 'fcztcx'
    || value.modulePath !== 'modules/alipay-android' || value.acceptedAt !== ACCEPTED
    || value.adr !== 'docs/adr/ADR-0016-支付宝素材视频语音内部候选第六窗口续期.md'
    || value.expiresAt !== '2026-12-13T03:00:00.000Z' || !Number.isFinite(now)
    || now < Date.parse(ACCEPTED) || now >= Date.parse(value.expiresAt)
    || value.sdkVersion !== '15.8.42' || value.sdkArchiveSha256 !== 'a6c301708b59a3a7cda843cf02e7b3b0b44afd96819f0a18890322e9868abf28'
    || value.apiBaseUrl !== 'https://staging.fcztcx.com/mobile-candidate/app-api'
    || value.issuer !== 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867'
    || value.alipay?.appId !== '2021006197615874' || value.alipay?.sellerId !== '2088451735216282'
    || value.alipay?.notifyUrl !== `${value.apiBaseUrl}/api/payments/provider-events/alipay`) fail();
  return value;
}

function assertAndroidProductionManifest(value = productionCandidate) {
  if (value.id !== 'alipay-android-prod-20261211-v1' || value.capabilityId !== 'alipay-app-sdk'
    || value.status !== 'approved-production-store-release' || value.productionEligible !== true
    || value.platform !== 'android' || value.environment !== 'production' || value.profile !== 'production-android'
    || value.distribution !== 'store' || value.applicationId !== 'com.fcztcx.mobile' || value.loginScheme !== 'fcztcx'
    || value.modulePath !== 'modules/alipay-android' || value.expiresAt !== null
    || value.sdkVersion !== '15.8.42' || value.sdkArchiveSha256 !== 'a6c301708b59a3a7cda843cf02e7b3b0b44afd96819f0a18890322e9868abf28'
    || value.apiBaseUrl !== PRODUCTION_API_BASE_URL || value.issuer !== PRODUCTION_ISSUER
    || value.alipay?.appId !== '2021006197615874' || value.alipay?.sellerId !== '2088451735216282'
    || value.alipay?.notifyUrl !== `${PRODUCTION_API_BASE_URL}/api/payments/provider-events/alipay`) fail();
  return value;
}

function androidCandidateForBuild(env, now = Date.now()) {
  if (!env.IDO_ALIPAY_ANDROID_CANDIDATE) return null;
  if (env.IDO_ALIPAY_MAIN_CANDIDATE) fail();
  if (env.MOBILE_ENV === 'production' || env.IDO_ALIPAY_ANDROID_CANDIDATE === productionCandidate.id) {
    assertAndroidProductionManifest(productionCandidate);
    if (env.IDO_ALIPAY_ANDROID_CANDIDATE !== productionCandidate.id || env.EAS_BUILD_PROFILE !== productionCandidate.profile
      || env.EAS_BUILD_PLATFORM !== 'android' || env.MOBILE_ENV !== 'production'
      || env.MOBILE_ANDROID_APPLICATION_ID !== productionCandidate.applicationId || env.MOBILE_APP_SCHEME !== productionCandidate.loginScheme
      || env.MOBILE_DEVELOPMENT_CLIENT !== 'false' || env.EXPO_PUBLIC_API_BASE_URL !== productionCandidate.apiBaseUrl
      || env.EXPO_PUBLIC_OIDC_ISSUER !== productionCandidate.issuer) fail();
    return productionCandidate;
  }
  assertAndroidCandidateManifest(candidate, now);
  if (env.IDO_ALIPAY_ANDROID_CANDIDATE !== candidate.id || env.EAS_BUILD_PROFILE !== candidate.profile
    || env.EAS_BUILD_PLATFORM !== 'android' || env.MOBILE_ENV !== 'staging'
    || env.MOBILE_ANDROID_APPLICATION_ID !== candidate.applicationId || env.MOBILE_APP_SCHEME !== candidate.loginScheme
    || env.MOBILE_DEVELOPMENT_CLIENT !== 'false' || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
    || env.EXPO_PUBLIC_OIDC_ISSUER !== candidate.issuer) fail();
  return candidate;
}

function assertAndroidCandidateExpoConfig(config, now = Date.now()) {
  const isProd = config.extra?.publicRuntime?.environment === 'production'
    || config.extra?.alipayAndroidCandidate?.id === productionCandidate.id;
  const active = isProd ? assertAndroidProductionManifest(productionCandidate) : assertAndroidCandidateManifest(candidate, now);
  if (config.extra?.alipayAndroidCandidate?.id !== active.id || config.extra.alipayAndroidCandidate.productionEligible !== active.productionEligible
    || config.extra?.publicRuntime?.environment !== active.environment || config.extra.publicRuntime.developmentClientEnabled !== false
    || config.android?.package !== active.applicationId || config.scheme !== active.loginScheme
    || config.newArchEnabled !== true || config.updates?.enabled !== false
    || JSON.stringify(config.platforms) !== '["android"]') fail();
  return active;
}

function androidCandidateRuntimeAllowed(native, platform, apiBaseUrl, now = Date.now()) {
  if (platform !== 'android' || !native) return false;
  if (apiBaseUrl === productionCandidate.apiBaseUrl) {
    try { assertAndroidProductionManifest(productionCandidate); } catch { return false; }
    return native.candidateId === productionCandidate.id
      && native.applicationId === productionCandidate.applicationId
      && native.environment === 'production';
  }
  try { assertAndroidCandidateManifest(candidate, now); } catch { return false; }
  return apiBaseUrl === candidate.apiBaseUrl && native.candidateId === candidate.id
    && native.applicationId === candidate.applicationId && native.expiresAt === candidate.expiresAt;
}

module.exports = {
  candidate,
  productionCandidate,
  assertAndroidCandidateManifest,
  assertAndroidProductionManifest,
  androidCandidateForBuild,
  assertAndroidCandidateExpoConfig,
  androidCandidateRuntimeAllowed,
};
