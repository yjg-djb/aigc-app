import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const require = createRequire(import.meta.url);
const { compileModsAsync } = require('expo/config-plugins');
const withAlipaySpike = require('../plugins/withAlipaySpike.cjs');
const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const configuration = () => ({ name: 'Alipay CNG verification', slug: 'alipay-cng-verification',
  android: { package: 'com.example.spike.alipay' }, platforms: ['android'], newArchEnabled: true,
  updates: { enabled: false }, extra: { mobileSpike: { capabilityId: 'alipay-app-sdk', environment: 'release-evidence', productionEligible: false } } });

test('installed Expo CNG compiler executes the plugin repeatably without generating or editing native files', async () => {
  const compile = async () => compileModsAsync(withAlipaySpike(configuration()), { projectRoot, platforms: ['android'], introspect: true });
  const first = (await compile())._internal.modResults.android.manifest;
  const second = (await compile())._internal.modResults.android.manifest;
  assert.deepEqual(first, second);
  assert.equal(first.manifest.application[0].$['android:allowBackup'], 'false');
  assert.equal(first.manifest.application[0].$['android:usesCleartextTraffic'], 'false');
});
