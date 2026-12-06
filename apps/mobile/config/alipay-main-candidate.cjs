const manifest = require('./alipay-main-candidate.json');
const candidate = Object.freeze({ ...manifest, alipay: Object.freeze({ ...manifest.alipay }) });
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

function candidateForBuild(env, now = Date.now()) {
  if (!env.IDO_ALIPAY_MAIN_CANDIDATE) return null;
  assertCandidateManifest(candidate, now);
  if (env.IDO_ALIPAY_MAIN_CANDIDATE !== candidate.id || env.EAS_BUILD_PROFILE !== candidate.profile
    || env.EAS_BUILD_PLATFORM !== 'ios' || env.MOBILE_ENV !== 'staging'
    || env.MOBILE_IOS_BUNDLE_ID !== candidate.bundleId || env.MOBILE_APP_SCHEME !== candidate.loginScheme
    || env.MOBILE_DEVELOPMENT_CLIENT !== 'false' || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
    || env.EXPO_PUBLIC_OIDC_ISSUER !== candidate.issuer) fail();
  return candidate;
}

function assertCandidateExpoConfig(config, now = Date.now()) {
  assertCandidateManifest(candidate, now);
  if (config.extra?.alipayMainCandidate?.id !== candidate.id || config.extra.alipayMainCandidate.productionEligible !== false
    || config.extra?.publicRuntime?.environment !== 'staging' || config.extra.publicRuntime.developmentClientEnabled !== false
    || config.ios?.bundleIdentifier !== candidate.bundleId || config.ios.appleTeamId !== candidate.teamId
    || JSON.stringify(config.scheme) !== JSON.stringify([candidate.loginScheme, candidate.paymentScheme])
    || config.newArchEnabled !== true || config.updates?.enabled !== false
    || JSON.stringify(config.platforms) !== '["ios"]') fail();
  return candidate;
}

function candidateRuntimeAllowed(native, platform, apiBaseUrl, now = Date.now()) {
  try { assertCandidateManifest(candidate, now); } catch { return false; }
  return platform === 'ios' && apiBaseUrl === candidate.apiBaseUrl && native?.candidateId === candidate.id
    && native.bundleId === candidate.bundleId && native.paymentScheme === candidate.paymentScheme
    && native.expiresAt === candidate.expiresAt;
}
module.exports = { candidate, assertCandidateManifest, candidateForBuild, assertCandidateExpoConfig, candidateRuntimeAllowed };
