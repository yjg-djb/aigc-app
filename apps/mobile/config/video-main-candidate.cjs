const manifest = require('./video-main-candidate.json');
const candidate = Object.freeze({ ...manifest });
const ID = 'feed-video-internal-20261014-v1';
const ACCEPTED = '2026-10-14T14:46:12.000Z';
const EXPIRES = '2026-10-21T14:46:12.000Z';
const fail = () => { throw new Error('VIDEO_INTERNAL_CANDIDATE_DENIED'); };

function assertVideoCandidate(value = candidate, now = Date.now()) {
  if (value.id !== ID || value.status !== 'accepted-internal-candidate-only' || value.productionEligible !== false
    || value.capabilityId !== 'short-video-feed' || value.packageName !== 'expo-video' || value.version !== '57.0.2'
    || value.integrity !== 'sha512-s8KDRpGNWOE7Vx7+1o89hGeXZ3evx00SrQ2+5odYcmvUikNvF59/VuFkg55+YIS981wVQz/07csK6hLAK/w4bQ=='
    || value.acceptedAt !== ACCEPTED || value.expiresAt !== EXPIRES || !Number.isFinite(now)
    || now < Date.parse(ACCEPTED) || now >= Date.parse(EXPIRES)
    || JSON.stringify(value.platforms) !== '["ios","android"]'
    || JSON.stringify(value.environments) !== '["development","staging"]'
    || JSON.stringify(value.profiles) !== '["development","internal-release","internal-video-android"]'
    || value.distribution !== 'internal' || value.backgroundPlayback !== false || value.pictureInPicture !== false
    || value.otaEnabled !== false || value.buildAuthorized !== false
    || value.baseline?.expo !== '57.0.10' || value.baseline?.['react-native'] !== '0.86.2' || value.baseline?.react !== '19.2.3'
    || value.bundleId !== 'com.fcztcx.mobile' || value.androidPackage !== 'com.fcztcx.mobile'
    || value.apiBaseUrl !== 'https://staging.fcztcx.com/mobile-candidate/app-api'
    || value.adr !== 'docs/adr/ADR-0010-build23支付宝与视频内部候选续期.md') fail();
  return value;
}

/** Every build containing this dependency is an internal candidate; no optional flag can bypass it. */
function videoCandidateForBuild(env, packageJson, eas, now = Date.now()) {
  assertVideoCandidate(candidate, now);
  if (!candidate.environments.includes(env.MOBILE_ENV)
    || env.MOBILE_IOS_BUNDLE_ID !== candidate.bundleId || env.MOBILE_ANDROID_APPLICATION_ID !== candidate.androidPackage
    || env.MOBILE_APP_SCHEME !== 'fcztcx' || env.EXPO_PUBLIC_API_BASE_URL !== candidate.apiBaseUrl
    || packageJson.dependencies?.['expo-video'] !== candidate.version) fail();
  for (const [name, version] of Object.entries(candidate.baseline)) if (packageJson.dependencies?.[name] !== version) fail();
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
module.exports = { candidate, assertVideoCandidate, videoCandidateForBuild };
