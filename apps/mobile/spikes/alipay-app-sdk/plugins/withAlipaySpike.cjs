const { withAndroidManifest } = require('expo/config-plugins');
const { assertAlipaySpikeConfig, configureAlipaySpikeManifest } = require('./spikePolicy.cjs');

module.exports = function withAlipaySpike(config) {
  assertAlipaySpikeConfig(config);
  return withAndroidManifest(config, async mod => {
    mod.modResults = configureAlipaySpikeManifest(mod.modResults);
    return mod;
  });
};
