const identifier = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/u;

/** Reject accidental installation into the consumer binary before native generation. */
function assertAlipaySpikeConfig(config) {
  if (typeof config?.android?.package !== 'string' || !identifier.test(config.android.package)
    || !config.android.package.includes('.spike.')) throw new Error('Alipay SDK requires an isolated .spike. Android package');
  if (config.newArchEnabled !== true || config.updates?.enabled !== false
    || config.extra?.mobileSpike?.capabilityId !== 'alipay-app-sdk'
    || config.extra.mobileSpike.productionEligible !== false
    || !['development', 'release-evidence'].includes(config.extra.mobileSpike.environment)
    || !Array.isArray(config.platforms) || config.platforms.length !== 1 || config.platforms[0] !== 'android') {
    throw new Error('Alipay spike requires Android-only New Architecture, disabled OTA and an explicit non-production profile');
  }
  return config;
}

function configureAlipaySpikeManifest(manifest) {
  const application = manifest?.manifest?.application?.[0];
  if (!application) throw new Error('Alipay spike requires one Android application');
  application.$ ??= {};
  // Existing secure-store backup exclusions still apply; the isolated payment app has no backup.
  application.$['android:allowBackup'] = 'false';
  application.$['android:usesCleartextTraffic'] = 'false';
  return manifest;
}

function configureAlipaySpikeGradleProperties(properties) {
  const required = ['android.enableMinifyInReleaseBuilds', 'android.enableShrinkResourcesInReleaseBuilds'];
  return [...properties.filter(item => item.type !== 'property' || !required.includes(item.key)),
    ...required.map(key => ({ type: 'property', key, value: 'true' }))];
}

module.exports = { assertAlipaySpikeConfig, configureAlipaySpikeManifest, configureAlipaySpikeGradleProperties };
