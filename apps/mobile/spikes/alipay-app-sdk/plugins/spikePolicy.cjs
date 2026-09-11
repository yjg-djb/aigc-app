const identifier = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/u;

/** Reject accidental installation into the consumer binary before native generation. */
function assertAlipaySpikeConfig(config) {
  if (typeof config?.android?.package !== 'string' || !identifier.test(config.android.package)
    || !config.android.package.includes('.spike.')) throw new Error('Alipay SDK requires an isolated .spike. Android package');
  if (config.newArchEnabled !== true || config.updates?.enabled !== false
    || config.extra?.mobileSpike?.capabilityId !== 'alipay-app-sdk'
    || config.extra.mobileSpike.productionEligible !== false
    || !['development', 'release-evidence'].includes(config.extra.mobileSpike.environment)
    || !Array.isArray(config.platforms) || !config.platforms.includes('android')
    || new Set(config.platforms).size !== config.platforms.length || config.platforms.some(value => !['android', 'ios'].includes(value))) {
    throw new Error('Alipay spike requires isolated platforms, New Architecture, disabled OTA and an explicit non-production profile');
  }
  if (config.platforms.includes('ios')) {
    const release = config.extra.mobileSpike.environment === 'release-evidence';
    const expectedId = release ? 'com.fcztcx.spike.alipay.release' : 'com.fcztcx.spike.alipay';
    const expectedScheme = release ? 'ido-alipay-spike-release' : 'ido-alipay-spike';
    if (config.ios?.bundleIdentifier !== expectedId || config.scheme !== expectedScheme
      || config.ios?.associatedDomains?.length) throw new Error('Alipay iOS spike requires its exact isolated Bundle ID and scheme');
  }
  return config;
}

function configureAlipaySpikeInfoPlist(info, config) {
  assertAlipaySpikeConfig(config);
  if (!config.platforms.includes('ios')) throw new Error('iOS spike platform is required');
  // Expo's introspection seed permits HTTP, including localhost. Replace the entire ATS
  // dictionary so every generated profile enforces HTTPS, including Development Metro.
  const scheme = `${config.scheme}-pay`;
  const types = info.CFBundleURLTypes ?? [];
  if (!Array.isArray(types) || types.some(type => !Array.isArray(type.CFBundleURLSchemes))) throw new Error('Invalid iOS URL scheme configuration');
  const ownedName = 'ido.alipay.payment';
  if (types.some(type => type.CFBundleURLName !== ownedName && type.CFBundleURLSchemes.includes(scheme))) throw new Error('Payment scheme is already owned');
  if (info.IdoAlipayCallbackScheme && info.IdoAlipayCallbackScheme !== scheme) throw new Error('Payment scheme mismatch');
  const queries = info.LSApplicationQueriesSchemes ?? [];
  if (!Array.isArray(queries) || queries.some(value => typeof value !== 'string')) throw new Error('Invalid iOS query schemes');
  return { ...info, IdoAlipayCallbackScheme: scheme,
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false },
    LSApplicationQueriesSchemes: [...new Set([...queries, 'alipay', 'alipays'])],
    CFBundleURLTypes: [...types.filter(type => type.CFBundleURLName !== ownedName), { CFBundleURLName: ownedName, CFBundleURLSchemes: [scheme] }],
  };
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

module.exports = { assertAlipaySpikeConfig, configureAlipaySpikeManifest, configureAlipaySpikeGradleProperties, configureAlipaySpikeInfoPlist };
