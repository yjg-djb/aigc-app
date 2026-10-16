const { AndroidConfig, withAndroidManifest, withEntitlementsPlist, withInfoPlist } = require('expo/config-plugins');
const { assertWechatCandidate } = require('../config/wechat-candidate.cjs');

const PREFIX = 'com.fcztcx.wechat.';
const QUERIES = ['weixin', 'weixinULAPI', 'weixinURLParamsAPI'];

/** iOS: candidate markers, the AppID return scheme, WeChat query schemes. Any conflicting pre-existing value is refused. */
function configureInfoPlist(info, candidate) {
  const c = assertWechatCandidate(candidate);
  const types = info.CFBundleURLTypes ?? [], queries = info.LSApplicationQueriesSchemes ?? [];
  if (!Array.isArray(types) || !Array.isArray(queries) || queries.some(q => typeof q !== 'string')
    || types.some(t => !t || !Array.isArray(t.CFBundleURLSchemes) || (t.CFBundleURLSchemes.includes(c.appId)
      && !(t.CFBundleURLName === 'ido.wechat.payment' && JSON.stringify(t.CFBundleURLSchemes) === JSON.stringify([c.appId]))))
    || (info.IdoWechatAppId && info.IdoWechatAppId !== c.appId)) throw new Error('WECHAT_CALLBACK_CONFLICT');
  return { ...info, IdoWechatCandidateId: c.id, IdoWechatCandidateEnvironment: c.environment, IdoWechatCandidateProductionEligible: false,
    IdoWechatCandidateExpiresAt: c.expiresAt, IdoWechatAppId: c.appId, IdoWechatUniversalLink: c.universalLink,
    LSApplicationQueriesSchemes: [...new Set([...queries, ...QUERIES])],
    CFBundleURLTypes: [...types.filter(t => t.CFBundleURLName !== 'ido.wechat.payment'), { CFBundleURLName: 'ido.wechat.payment', CFBundleURLSchemes: [c.appId] }] };
}

/** iOS: Universal Link return requires exactly this host in Associated Domains. */
function configureEntitlements(entitlements, candidate) {
  const c = assertWechatCandidate(candidate), host = `applinks:${new URL(c.universalLink).host}`;
  const domains = entitlements['com.apple.developer.associated-domains'] ?? [];
  if (!Array.isArray(domains) || domains.some(d => typeof d !== 'string')) throw new Error('WECHAT_ENTITLEMENT_CONFLICT');
  return { ...entitlements, 'com.apple.developer.associated-domains': [...new Set([...domains, host])] };
}

/** Android: the five markers IdoWechatModule.kt requires; any pre-existing different value is a conflict. */
function configureAndroidManifest(manifest, candidate) {
  const c = assertWechatCandidate(candidate);
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const values = { CANDIDATE_ID: c.id, ENVIRONMENT: c.environment, PRODUCTION_ELIGIBLE: 'false', EXPIRES_AT: c.expiresAt, APP_ID: c.appId };
  for (const item of (application['meta-data'] ?? []).filter(i => String(i?.$?.['android:name'] ?? '').startsWith(PREFIX))) {
    const key = item.$['android:name'].slice(PREFIX.length);
    if (!Object.hasOwn(values, key) || item.$['android:value'] !== values[key]) throw new Error('WECHAT_ANDROID_MANIFEST_CONFLICT');
  }
  for (const [key, value] of Object.entries(values)) AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, PREFIX + key, value);
  return manifest;
}

module.exports = (config, candidate) => {
  assertWechatCandidate(candidate);
  config = withInfoPlist(config, mod => { mod.modResults = configureInfoPlist(mod.modResults, candidate); return mod; });
  config = withEntitlementsPlist(config, mod => { mod.modResults = configureEntitlements(mod.modResults, candidate); return mod; });
  return withAndroidManifest(config, mod => { mod.modResults = configureAndroidManifest(mod.modResults, candidate); return mod; });
};
Object.assign(module.exports, { configureInfoPlist, configureEntitlements, configureAndroidManifest });
