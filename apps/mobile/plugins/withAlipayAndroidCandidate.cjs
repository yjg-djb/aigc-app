const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');
const { assertAndroidCandidateExpoConfig } = require('../config/alipay-android-candidate.cjs');

const PREFIX = 'com.fcztcx.alipay.';

/** Writes exactly the four candidate markers IdoAlipayModule.kt requires; any pre-existing different value is a conflict. */
function configureAndroidManifest(manifest, config) {
  const c = assertAndroidCandidateExpoConfig(config);
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  const values = {
    CANDIDATE_ID: c.id,
    ENVIRONMENT: c.environment,
    PRODUCTION_ELIGIBLE: c.productionEligible === true ? 'true' : 'false',
    ...(c.expiresAt ? { EXPIRES_AT: c.expiresAt } : {}),
  };
  const existing = (application['meta-data'] ?? []).filter(item => String(item?.$?.['android:name'] ?? '').startsWith(PREFIX));
  for (const item of existing) {
    const key = item.$['android:name'].slice(PREFIX.length);
    if (!Object.hasOwn(values, key) || item.$['android:value'] !== values[key]) throw new Error('ALIPAY_ANDROID_MANIFEST_CONFLICT');
  }
  for (const [key, value] of Object.entries(values)) AndroidConfig.Manifest.addMetaDataItemToMainApplication(application, PREFIX + key, value);
  return manifest;
}
module.exports = config => { assertAndroidCandidateExpoConfig(config); return withAndroidManifest(config, mod => {
  mod.modResults = configureAndroidManifest(mod.modResults, config); return mod;
}); };
module.exports.configureAndroidManifest = configureAndroidManifest;
