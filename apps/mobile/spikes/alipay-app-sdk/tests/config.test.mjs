import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { assertAlipaySpikeConfig, configureAlipaySpikeManifest, configureAlipaySpikeGradleProperties } = require('../plugins/spikePolicy.cjs');
const config = () => ({ android: { package: 'com.example.spike.alipay' }, platforms: ['android'], newArchEnabled: true,
  updates: { enabled: false }, extra: { mobileSpike: { capabilityId: 'alipay-app-sdk', environment: 'release-evidence', productionEligible: false } } });

test('only an explicitly isolated Android build is admitted', () => {
  assert.doesNotThrow(() => assertAlipaySpikeConfig(config()));
  for (const change of [value => { value.android.package = 'com.example.consumer'; }, value => { value.newArchEnabled = false; },
    value => { value.updates.enabled = true; }, value => { value.extra.mobileSpike.environment = 'production'; },
    value => { value.extra.mobileSpike.productionEligible = true; }, value => { value.platforms.push('ios'); }]) {
    const value = config(); change(value); assert.throws(() => assertAlipaySpikeConfig(value));
  }
});

test('Release evidence enables R8 and resource shrinking without duplicate Gradle properties', () => {
  const original = [{ type: 'property', key: 'newArchEnabled', value: 'true' }, { type: 'property', key: 'android.enableMinifyInReleaseBuilds', value: 'false' }];
  const configured = configureAlipaySpikeGradleProperties(original);
  assert.deepEqual(configureAlipaySpikeGradleProperties(configured), configured);
  assert.equal(configured.find(item => item.key === 'android.enableMinifyInReleaseBuilds').value, 'true');
  assert.equal(configured.find(item => item.key === 'android.enableShrinkResourcesInReleaseBuilds').value, 'true');
  assert.equal(configured.find(item => item.key === 'newArchEnabled').value, 'true');
});

test('CNG changes only the intended application flags, preserves auth and SDK manifest and is repeatable', () => {
  const value = { manifest: { application: [{ $: { 'android:label': 'spike', 'android:allowBackup': 'true' },
    activity: [{ $: { 'android:name': '.MainActivity' }, 'intent-filter': ['synthetic-oidc-return'] }] }],
    queries: [{ package: [{ $: { 'android:name': 'com.eg.android.AlipayGphone' } }] }] } };
  const result = configureAlipaySpikeManifest(structuredClone(value));
  const expected = structuredClone(value);
  Object.assign(expected.manifest.application[0].$, { 'android:allowBackup': 'false', 'android:usesCleartextTraffic': 'false' });
  assert.deepEqual(result, expected);
  assert.deepEqual(configureAlipaySpikeManifest(result), expected);
  assert.throws(() => configureAlipaySpikeManifest({ manifest: {} }));
});
