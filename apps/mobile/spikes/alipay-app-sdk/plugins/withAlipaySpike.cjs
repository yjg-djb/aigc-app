const { withAndroidManifest, withGradleProperties, withDangerousMod, withInfoPlist } = require('expo/config-plugins');
const { assertAlipaySpikeConfig, configureAlipaySpikeManifest, configureAlipaySpikeGradleProperties, configureAlipaySpikeInfoPlist } = require('./spikePolicy.cjs');
const { configureDebugManifests } = require('./configureDebugManifests.cjs');

module.exports = function withAlipaySpike(config) {
  assertAlipaySpikeConfig(config);
  if (config.platforms.includes('ios')) config = withInfoPlist(config, mod => {
    mod.modResults = configureAlipaySpikeInfoPlist(mod.modResults, config);
    return mod;
  });
  config = withAndroidManifest(config, async mod => {
    mod.modResults = configureAlipaySpikeManifest(mod.modResults);
    return mod;
  });
  config = withGradleProperties(config, mod => {
    mod.modResults = configureAlipaySpikeGradleProperties(mod.modResults);
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    await configureDebugManifests(mod.modRequest.platformProjectRoot);
    return mod;
  }]);
};
