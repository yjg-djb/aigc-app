import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createConfig } from '../app.config.mjs';

const require = createRequire(import.meta.url);
const { configureAlipaySpikeInfoPlist, assertAlipaySpikeConfig } = require('../plugins/spikePolicy.cjs');
const { compileModsAsync } = require('expo/config-plugins');
const withAlipaySpike = require('../plugins/withAlipaySpike.cjs');
const projectRoot = fileURLToPath(new URL('../../../', import.meta.url));
const input = { environment: 'development', apiBaseUrl: null, oidcIssuer: null, oidcRegistrationVerified: false, alipay: null };

for (const environment of ['development', 'release-evidence']) test(`iOS ${environment} keeps payment and OIDC schemes isolated and preserves existing entries`, () => {
  const config = createConfig({ ...input, environment });
  const original = { CFBundleURLTypes: [{ CFBundleURLName: 'login', CFBundleURLSchemes: [config.scheme] }],
    LSApplicationQueriesSchemes: ['oidc'], NSAppTransportSecurity: { NSAllowsLocalNetworking: true } };
  const result = configureAlipaySpikeInfoPlist(original, config);
  assert.deepEqual(result.CFBundleURLTypes[0], original.CFBundleURLTypes[0]);
  assert.equal(result.IdoAlipayCallbackScheme, `${config.scheme}-pay`);
  assert.deepEqual(result.CFBundleURLTypes[1].CFBundleURLSchemes, [`${config.scheme}-pay`]);
  assert.deepEqual(result.LSApplicationQueriesSchemes, ['oidc', 'alipay', 'alipays']);
  assert.equal(result.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
  assert.equal(result.NSAppTransportSecurity.NSAllowsLocalNetworking, false);
  assert.deepEqual(configureAlipaySpikeInfoPlist(result, config), result);
  assert.equal(original.NSAppTransportSecurity.NSAllowsLocalNetworking, true);
});

test('main Bundle ID, wrong environment callback, web and OTA are rejected', () => {
  for (const mutate of [config => { config.ios.bundleIdentifier = 'com.fcztcx.mobile'; },
    config => { config.scheme = 'ido-alipay-spike-release'; }, config => { config.platforms.push('web'); },
    config => { config.updates.enabled = true; }, config => { config.ios.associatedDomains = ['applinks:unverified.example']; }]) {
    const config = createConfig(input); mutate(config); assert.throws(() => assertAlipaySpikeConfig(config));
  }
  for (const info of [{ IdoAlipayCallbackScheme: 'consumer-pay' },
    { CFBundleURLTypes: [{ CFBundleURLName: 'login', CFBundleURLSchemes: ['ido-alipay-spike-pay'] }] }]) {
    assert.throws(() => configureAlipaySpikeInfoPlist(info, createConfig(input)));
  }
});

test('CNG removes template and inherited ATS exceptions, including localhost', () => {
  for (const ats of [{ NSAllowsArbitraryLoads: true },
    { NSAllowsArbitraryLoads: true, NSExceptionDomains: { localhost: { NSExceptionAllowsInsecureHTTPLoads: true } } },
    { NSExceptionDomains: { 'example.test': {} }, NSAllowsArbitraryLoadsInWebContent: true }]) {
    assert.deepEqual(configureAlipaySpikeInfoPlist({ NSAppTransportSecurity: ats }, createConfig(input)).NSAppTransportSecurity,
      { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false });
  }
});

test('actual installed Expo iOS mod compiler applies the payment callback without native generation', async () => {
  const compile = async () => compileModsAsync(withAlipaySpike(createConfig(input)), { projectRoot, platforms: ['ios'], introspect: true });
  const first = (await compile())._internal.modResults.ios.infoPlist;
  const second = (await compile())._internal.modResults.ios.infoPlist;
  assert.deepEqual(first, second);
  assert.equal(first.IdoAlipayCallbackScheme, 'ido-alipay-spike-pay');
  assert.ok(first.CFBundleURLTypes.some(type => type.CFBundleURLSchemes.includes('ido-alipay-spike-pay')));
  assert.equal(first.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
});
