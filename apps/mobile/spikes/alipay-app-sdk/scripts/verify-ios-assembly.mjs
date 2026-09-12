import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../app.config.mjs';

// Read-only CNG introspection and autolinking. Never prebuild, install pods or invoke Xcode.
const project = realpathSync(fileURLToPath(new URL('../', import.meta.url)));
const consumer = path.resolve(project, '../..');
const require = createRequire(import.meta.url);
const expo = path.dirname(require.resolve('expo/package.json'));
const cli = path.join(path.dirname(require.resolve('expo-modules-autolinking/package.json', { paths: [expo] })), 'bin/expo-modules-autolinking.js');
const { compileModsAsync } = require('expo/config-plugins');
const withAlipaySpike = require('../plugins/withAlipaySpike.cjs');
function link(cwd) {
  const result = spawnSync(process.execPath, [cli, 'resolve', '--platform', 'ios', '--json'],
    { cwd, encoding: 'utf8', windowsHide: true, timeout: 30000, maxBuffer: 4 * 1024 * 1024 });
  assert.equal(result.status, 0, 'iOS autolinking must resolve');
  return JSON.parse(result.stdout).modules.filter(item => item.packageName === '@fcztcx-spikes/alipay');
}

for (const environment of ['development', 'release-evidence']) {
  const config = createConfig({ environment, apiBaseUrl: null, oidcIssuer: null, oidcRegistrationVerified: false, alipay: null });
  const result = await compileModsAsync(withAlipaySpike(config), { projectRoot: project, platforms: ['ios'], introspect: true });
  const info = result._internal.modResults.ios.infoPlist;
  assert.equal(info.IdoAlipayCallbackScheme, `${config.scheme}-pay`);
  assert.deepEqual(info.NSAppTransportSecurity, { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false });
}
const modules = link(project);
assert.equal(modules.length, 1);
assert.deepEqual(modules[0].appDelegateSubscribers, ['IdoAlipayAppDelegateSubscriber']);
assert.deepEqual(modules[0].modules.map(item => item.class), ['IdoAlipayModule']);
assert.equal(modules[0].pods[0].podName, 'IdoAlipay');
assert.equal(realpathSync(modules[0].pods[0].podspecDir), realpathSync(path.join(project, 'modules/alipay/ios')));
assert.deepEqual(link(consumer), []);
console.log(JSON.stringify({ scope: 'ios-config-and-autolinking-only', profiles: 2,
  moduleResolved: true, subscriberResolved: true, consumerExcluded: true, nativeBuild: false, deviceAcceptance: false }));
