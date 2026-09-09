const { withAndroidManifest, withGradleProperties } = require('expo/config-plugins');
const { assertAlipaySpikeConfig, configureAlipaySpikeManifest, configureAlipaySpikeGradleProperties } = require('./spikePolicy.cjs');

module.exports = function withAlipaySpike(config) {
  assertAlipaySpikeConfig(config);
  config = withAndroidManifest(config, async mod => {
    mod.modResults = configureAlipaySpikeManifest(mod.modResults);
    return mod;
  });
  return withGradleProperties(config, mod => {
    mod.modResults = configureAlipaySpikeGradleProperties(mod.modResults);
    return mod;
  });
};
