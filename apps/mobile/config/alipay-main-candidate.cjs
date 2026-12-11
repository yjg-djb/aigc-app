const manifest = require('./alipay-main-candidate.json');
const candidate = Object.freeze({ ...manifest, alipay: Object.freeze({ ...manifest.alipay }) });
const PRODUCTION_API_BASE_URL = 'https://api.fcztcx.com/app-api';
const PRODUCTION_ISSUER = 'https://api.fcztcx.com/auth/realms/ido-production';
const productionCandidate = Object.freeze({
  id: 'alipay-ios-prod-20261211-v1',
  capabilityId: 'alipay-app-sdk',
  status: 'approved-production-store-release',
  productionEligible: true,
  platform: 'ios',
  environment: 'production',
  profile: 'production-ios',
  distribution: 'store',
  bundleId: 'com.fcztcx.mobile',
  teamId: 'MGYGWUY59K',
  loginScheme: 'fcztcx',
  paymentScheme: 'fcztcx-alipay-pay',
  expiresAt: null,
  modulePath: 'modules/alipay',
  sdkVersion: '15.8.30',
  sdkArchiveSha256: '9391ce3555c86321d19a67eaf6b8a04702582476a90e19e3b75e141a33d98e70',
  apiBaseUrl: PRODUCTION_API_BASE_URL,
  issuer: PRODUCTION_ISSUER,
  alipay: Object.freeze({
    appId: '2021006197615874',
    sellerId: '2088451735216282',
    notifyUrl: `${PRODUCTION_API_BASE_URL}/api/payments/provider-events/alipay`,
  }),
  acceptedAt: '2026-12-11T07:15:00.000Z',
  adr: 'docs/adr/ADR-0017-具象v1.0正式上架生产准入与双端商店构建配置.md',
});
const fail = () => { throw new Error('ALIPAY_MAIN_CANDIDATE_DENIED'); };

function assertCandidateManifest(value = candidate, now = Date.now()) {
  if (value.id !== 'alipay-ios-internal-20261206-v1' || value.capabilityId !== 'alipay-app-sdk'
    || value.status !== 'accepted-internal-candidate-only' || value.productionEligible !== false
    || value.platform !== 'ios' || value.environment !== 'staging' || value.profile !== 'internal-release'
    || value.distribution !== 'internal' || value.bundleId !== 'com.fcztcx.mobile' || value.teamId !== 'MGYGWUY59K'
    || value.loginScheme !== 'fcztcx' || value.paymentScheme !== 'fcztcx-alipay-pay' || value.modulePath !== 'modules/alipay'
    || value.acceptedAt !== '2026-12-06T03:00:00.000Z' || value.adr !== 'docs/adr/ADR-0016-支付宝素材视频语音内部候选第六窗口续期.md'
    || value.expiresAt !== '2026-12-13T03:00:00.000Z' || !Number.isFinite(now)
    || now < Date.parse('2026-12-06T03:00:00.000Z') || now >= Date.parse(value.expiresAt)
    || value.sdkVersion !== '15.8.30' || value.sdkArchiveSha256 !== '9391ce3555c86321d19a67eaf6b8a04702582476a90e19e3b75e141a33d98e70'
    || value.apiBaseUrl !== 'https://staging.fcztcx.com/mobile-candidate/app-api'
    || value.issuer !== 'https://staging.fcztcx.com/mobile-candidate/auth/realms/ido-candidate-34bcd68236c945dcaa6c181b1d505867'
    || value.alipay?.appId !== '2021006197615874' || value.alipay?.sellerId !== '2088451735216282'
    || value.alipay?.notifyUrl !== `${value.apiBaseUrl}/api/payments/provider-events/alipay`) fail();
  return value;
}

function assertProductionManifest(value = productionCandidate) {
  if (value.id !== 'alipay-ios-prod-20261211-v1' || value.capabilityId !== 'alipay-app-sdk'
    || value.status !== 'approved-production-store-release' || value.productionEligible !== true
    || value.platform !== 'ios' || value.environment !== 'production' || value.profile !== 'production-ios'
    || value.distribution !== 'store' || value.bundleId !== 'com.fcztcx.mobile' || value.teamId !== 'MGYGWUY59K'
    || value.loginScheme !== 'fcztcx' || value.paymentScheme !== 'fcztcx-alipay-pay' || value.modulePath !== 'modules/alipay'
    || value.expiresAt !== null || value.sdkVersion !== '15.8.30'
    || value.sdkArchiveSha256 !== '9391ce3555c86321d19a67eaf6b8a04702582476a90e19e3b75e141a33d98e70'
    || value.apiBaseUrl !== PRODUCTION_API_BASE_URL || value.issuer !== PRODUCTION_ISSUER
    || value.alipay?.appId !== '2021006197615874' || value.alipay?.sellerId !== '2088451735216282'
    || value.alipay?.notifyUrl !== `${PRODUCTION_API_BASE_URL}/api/payments/provider-events/alipay`) fail();
  return value;
}

function candidateForBuild(env, now = Date.now()) {
  if (!env.IDO_ALIPAY_MAIN_CANDIDATE) return null;
  if (env.IDO_ALIPAY_ANDROID_CANDIDATE) fail();
  if (env.MOBILE_ENV === 'production' || env.IDO_ALIPAY_MAIN_CANDIDATE === productionCandidate.id) {
    assertProductionManifest(productionCandidate);
    if (env.IDO_ALIPAY_MAIN_CANDIDATE !== productionCandidate.id || env.EAS_BUILD_PROFILE !== productionCandidate.profile
      || env.EAS_BUILD_PLATFORM !== 'ios' || env.MOBILE_ENV !== 'production'
      || env.MOBILE_IOS_BUNDLE_ID !== productionCandidate.bundleId || env.MOBILE_APP_SCHEME !== productionCandidate.loginScheme
      || env.MOBILE_DEVELOPMENT_CLIENT !== 'false' || env.EXPO_PUBLIC_API_BASE_URL !== productionCandidate.apiBaseUrl
      || env.EXPO_PUBLIC_OIDC_ISSUER !== productionCandidate.issuer) fail();
    return productionCandidate;
  }
  assertCandidateManifest(candidate, now);
  if (env.IDO_ALIPAY_MAIN_CANDIDATE !== candidate.id || env.EAS_BUILD_PROFILE !== candidate.profile
    || env.EAS_BUILD_PLATFORM !== 'ios' || env.MOBILE_ENV !== 'staging'
    || env.MOBILE_IOS_BUNDLE_ID !== candidate.bundleId || env.MOBILE_APP_SCHEME !== candidate.loginScheme
    || env.MOBILE_DEVELOPMENT_CLIENT !== 'false' || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
    || env.EXPO_PUBLIC_OIDC_ISSUER !== candidate.issuer) fail();
  return candidate;
}

function assertCandidateExpoConfig(config, now = Date.now()) {
  const isProd = config.extra?.publicRuntime?.environment === 'production'
    || config.extra?.alipayMainCandidate?.id === productionCandidate.id;
  const active = isProd ? assertProductionManifest(productionCandidate) : assertCandidateManifest(candidate, now);
  if (config.extra?.alipayMainCandidate?.id !== active.id || config.extra.alipayMainCandidate.productionEligible !== active.productionEligible
    || config.extra?.publicRuntime?.environment !== active.environment || config.extra.publicRuntime.developmentClientEnabled !== false
    || config.ios?.bundleIdentifier !== active.bundleId || config.ios.appleTeamId !== active.teamId
    || JSON.stringify(config.scheme) !== JSON.stringify([active.loginScheme, active.paymentScheme])
    || config.newArchEnabled !== true || config.updates?.enabled !== false
    || JSON.stringify(config.platforms) !== '["ios"]') fail();
  return active;
}

function candidateRuntimeAllowed(native, platform, apiBaseUrl, now = Date.now()) {
  if (platform !== 'ios' || !native) return false;
  if (apiBaseUrl === productionCandidate.apiBaseUrl) {
    try { assertProductionManifest(productionCandidate); } catch { return false; }
    return native.candidateId === productionCandidate.id
      && native.bundleId === productionCandidate.bundleId
      && native.paymentScheme === productionCandidate.paymentScheme
      && native.environment === 'production';
  }
  try { assertCandidateManifest(candidate, now); } catch { return false; }
  return apiBaseUrl === candidate.apiBaseUrl && native.candidateId === candidate.id
    && native.bundleId === candidate.bundleId && native.paymentScheme === candidate.paymentScheme
    && native.expiresAt === candidate.expiresAt;
}

module.exports = {
  candidate,
  productionCandidate,
  assertCandidateManifest,
  assertProductionManifest,
  candidateForBuild,
  assertCandidateExpoConfig,
  candidateRuntimeAllowed,
};
