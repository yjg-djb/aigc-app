const manifest = require('./wechat-candidate.json');
const fail = () => { throw new Error('WECHAT_CANDIDATE_DENIED'); };
const WEEK = 7 * 86_400_000;

/** Exact shape required once an admission ADR supplies the registered AppID. The pending spike manifest always fails. */
function assertWechatCandidate(value = manifest, now = Date.now()) {
  const accepted = Date.parse(value?.acceptedAt), expires = Date.parse(value?.expiresAt);
  if (!value || typeof value.id !== 'string' || !/^wechat-internal-20[0-9]{6}-v[0-9]+$/u.test(value.id)
    || value.capabilityId !== 'wechat-open-sdk' || value.status !== 'accepted-internal-candidate-only' || value.productionEligible !== false
    || value.environment !== 'staging' || value.bundleId !== 'com.fcztcx.mobile' || value.applicationId !== 'com.fcztcx.mobile'
    || value.teamId !== 'MGYGWUY59K' || typeof value.appId !== 'string' || !/^wx[0-9a-f]{16}$/u.test(value.appId)
    || typeof value.merchantId !== 'string' || !/^[0-9]{8,12}$/u.test(value.merchantId)
    || typeof value.universalLink !== 'string' || !/^https:\/\/staging\.fcztcx\.com\/[a-z0-9-]+\/$/u.test(value.universalLink)
    || !Number.isFinite(accepted) || !Number.isFinite(expires) || expires - accepted !== WEEK
    || new Date(accepted).toISOString() !== value.acceptedAt || new Date(expires).toISOString() !== value.expiresAt
    || !Number.isFinite(now) || now < accepted || now >= expires
    || value.apiBaseUrl !== 'https://staging.fcztcx.com/mobile-candidate/app-api'
    || value.iosSdk?.archiveSha256 !== 'ebbdd935f840bedabe1c39ad6149356b37764645ff939ce0160a438520545697'
    || value.androidSdk?.aarSha256 !== 'c3c3215f2bc7f6aad0454541f9bdd91878cdb15b64d35e194a6c9240000c5d48'
    || typeof value.adr !== 'string' || !value.adr.startsWith('docs/adr/ADR-')) fail();
  return value;
}

/** Native runtime gate: the module's own pinned values must equal the admitted manifest and platform. */
function wechatRuntimeAllowed(candidate, native, platform, apiBaseUrl, now = Date.now()) {
  try { assertWechatCandidate(candidate, now); } catch { return false; }
  const identity = platform === 'ios' ? native?.bundleId === candidate.bundleId : platform === 'android' ? native?.applicationId === candidate.applicationId : false;
  return identity && apiBaseUrl === candidate.apiBaseUrl && native?.candidateId === candidate.id && native.appId === candidate.appId
    && native.expiresAt === candidate.expiresAt;
}
module.exports = { manifest, assertWechatCandidate, wechatRuntimeAllowed };
