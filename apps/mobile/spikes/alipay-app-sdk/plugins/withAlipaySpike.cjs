const { withAndroidManifest, withGradleProperties, withDangerousMod } = require('expo/config-plugins');
const { assertAlipaySpikeConfig, configureAlipaySpikeManifest, configureAlipaySpikeGradleProperties } = require('./spikePolicy.cjs');
const { configureDebugManifests } = require('./configureDebugManifests.cjs');

module.exports = function withAlipaySpike(config) {
  assertAlipaySpikeConfig(config);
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
