import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createConfig } from '../app.config.mjs';
import { resolveSpikeConfiguration } from '../configuration.cjs';

const missing = { environment: 'development', apiBaseUrl: null, oidcIssuer: null, oidcRegistrationVerified: false, alipay: null };
const configured = { ...missing, apiBaseUrl: 'https://api.example.test/mobile-candidate/app-api', oidcIssuer: 'https://auth.example.test/realms/payment', oidcRegistrationVerified: true,
  alipay: { appId: '2026000000000001', sellerId: '2088000000000001', notifyUrl: 'https://api.example.test/mobile-candidate/app-api/api/payments/provider-events/alipay', testPaymentAuthorized: false } };

test('an unconfigured binary is inspectable and cannot silently enable login or payment', () => {
  const scope = resolveSpikeConfiguration(missing);
  assert.equal(scope.oidcRegistrationVerified, false); assert.equal(scope.alipay, null);
  assert.equal(createConfig(missing).extra.mobileSpike.productionEligible, false);
});
test('development and release-evidence use distinct package, OIDC client and callback with no consumer scheme', () => {
  const dev = resolveSpikeConfiguration(configured), release = resolveSpikeConfiguration({ ...configured, environment: 'release-evidence' });
  assert.notEqual(dev.applicationId, release.applicationId); assert.notEqual(dev.clientId, release.clientId);
  assert.notEqual(dev.redirectUri, release.redirectUri);
  for (const scope of [dev, release]) { assert.match(scope.applicationId, /^com\.fcztcx\.spike\.alipay/u); assert.notEqual(scope.scheme, 'fcztcx'); }
  const config = createConfig({ ...configured, environment: 'release-evidence' });
  assert.equal(config.plugins.includes('expo-dev-client'), false); assert.equal(config.updates.enabled, false);
  assert.ok(config.android.blockedPermissions.includes('android.permission.SYSTEM_ALERT_WINDOW'));
  assert.equal(config.extra.eas, undefined);
});
for (const [label, change] of [
  ['production', value => { value.environment = 'production'; }],
  ['inherited profile name', value => { value.environment = 'constructor'; }],
  ['private key field', value => { value.privateKey = 'must-not-be-accepted'; }],
  ['merchant secret field', value => { value.alipay.secret = 'must-not-be-accepted'; }],
  ['HTTP API', value => { value.apiBaseUrl = 'http://api.example.test'; }],
  ['credential URL', value => { value.oidcIssuer = 'https://user:password@auth.example.test'; }],
  ['query URL', value => { value.apiBaseUrl = 'https://api.example.test?secret=ignored'; }],
  ['callback registration incomplete', value => { value.oidcRegistrationVerified = false; }],
  ['boolean string', value => { value.alipay.testPaymentAuthorized = 'false'; }],
  ['arbitrary notification handler', value => { value.alipay.notifyUrl = 'https://api.example.test/other'; }],
]) test(`configuration rejects ${label}`, () => { const input = structuredClone(configured); change(input); assert.throws(() => resolveSpikeConfiguration(input)); });
test('spike uses exactly the approved consumer npm baseline and frozen dependency graph', async () => {
  const json = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  const [spike, parent] = await Promise.all([json('../package.json'), json('../../../package.json')]);
  assert.deepEqual(spike.dependencies, parent.dependencies); assert.deepEqual(spike.devDependencies, parent.devDependencies);
  for (const path of ['pnpm-lock.yaml', 'pnpm-workspace.yaml']) assert.equal(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'), await readFile(new URL(`../../../${path}`, import.meta.url), 'utf8'));
});
