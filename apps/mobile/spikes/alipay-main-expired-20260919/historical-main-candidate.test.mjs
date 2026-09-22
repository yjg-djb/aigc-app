import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isAlipayCandidateReturn } from '../src/platform/payments/alipayCallbackPolicy.ts';
import { candidate, candidateForBuild, candidateRuntimeAllowed, assertCandidateManifest } from '../config/alipay-main-candidate.cjs';
import { createMainAlipayRuntime } from '../src/platform/payments/mainAlipayRuntime.ts';
import { paymentRuntime } from '../src/shared/payments/paymentRuntime.ts';
import { admittedAlipayInternalSource } from '../../../scripts/mobile-alipay-candidate-admission.mjs';
const require = createRequire(import.meta.url);
const { configureInfoPlist } = require('../plugins/withAlipayMainCandidate.cjs');
const { compileModsAsync, IOSConfig } = require('expo/config-plugins');
const withCandidate = require('../plugins/withAlipayMainCandidate.cjs');
const mobileRoot = fileURLToPath(new URL('../', import.meta.url)).replace(/[\\/]$/u, '');
const root = fileURLToPath(new URL('../../../', import.meta.url)).replace(/[\\/]$/u, '');
const now = Date.parse('2026-09-12T12:00:00Z');
const env = { IDO_ALIPAY_MAIN_CANDIDATE: candidate.id, EAS_BUILD_PROFILE: 'internal-release', EAS_BUILD_PLATFORM: 'ios',
  MOBILE_ENV: 'staging', MOBILE_IOS_BUNDLE_ID: candidate.bundleId, MOBILE_ANDROID_APPLICATION_ID: candidate.bundleId,
  MOBILE_APP_SCHEME: 'fcztcx', MOBILE_DEVELOPMENT_CLIENT: 'false', EXPO_PUBLIC_API_BASE_URL: candidate.apiBaseUrl,
  EXPO_PUBLIC_OIDC_ISSUER: candidate.issuer };
Object.assign(process.env, env);
const { createConfig } = await import('../app.config.mjs');
const nativeConfig = { candidateId: candidate.id, bundleId: candidate.bundleId, paymentScheme: candidate.paymentScheme, expiresAt: candidate.expiresAt };

test('only the exact internal iOS profile can request the candidate', () => {
  assert.equal(candidateForBuild(env, now), candidate);
  assert.equal(candidateForBuild({}, now), null);
  for (const [key, value] of [['IDO_ALIPAY_MAIN_CANDIDATE','other'], ['EAS_BUILD_PROFILE','production'],
    ['EAS_BUILD_PLATFORM','android'], ['MOBILE_ENV','production'], ['MOBILE_IOS_BUNDLE_ID','com.fcztcx.spike.alipay.release'],
    ['MOBILE_APP_SCHEME','other'], ['MOBILE_DEVELOPMENT_CLIENT','true'], ['EXPO_PUBLIC_API_BASE_URL','https://other.example'],
    ['EXPO_PUBLIC_OIDC_ISSUER','https://other.example/realm']]) {
    assert.throws(() => candidateForBuild({ ...env, [key]: value }, now));
    if (key === 'IDO_ALIPAY_MAIN_CANDIDATE') assert.equal(candidateForBuild({ ...env, [key]: undefined }, now), null);
    else assert.throws(() => candidateForBuild({ ...env, [key]: undefined }, now));
  }
  assert.throws(() => candidateForBuild(env, Date.parse(candidate.expiresAt)));
  assert.throws(() => assertCandidateManifest({ ...candidate, productionEligible: true }, now));
});

test('plugin preserves login callback, is idempotent and denies foreign payment owners', () => {
  const config = createConfig(env);
  const input = { CFBundleURLTypes: [{ CFBundleURLName: 'login', CFBundleURLSchemes: ['fcztcx'] }],
    NSAppTransportSecurity: { NSAllowsArbitraryLoads: true }, LSApplicationQueriesSchemes: ['oidc'] };
  const info = configureInfoPlist(input, config);
  assert.deepEqual(configureInfoPlist(info, config), info);
  assert.deepEqual(info.CFBundleURLTypes[0], input.CFBundleURLTypes[0]);
  assert.equal(info.IdoAlipayCallbackScheme, 'fcztcx-alipay-pay');
  assert.equal(info.IdoAlipayCandidateProductionEligible, false);
  assert.equal(info.NSAppTransportSecurity.NSAllowsArbitraryLoads, false);
  assert.throws(() => configureInfoPlist({ CFBundleURLTypes: [{ CFBundleURLName: 'foreign', CFBundleURLSchemes: [candidate.paymentScheme] }] }, config));
  for (const mutate of [c => { c.platforms = ['android']; }, c => { c.updates.enabled = true; },
    c => { c.ios.bundleIdentifier = 'com.other.app'; }, c => { c.ios.appleTeamId = 'OTHER'; },
    c => { c.extra.alipayMainCandidate.productionEligible = true; }, c => { c.extra.publicRuntime.environment = 'production'; }]) {
    const changed = structuredClone(config); mutate(changed); assert.throws(() => configureInfoPlist({}, changed));
  }
});

test('actual Expo mod compiler outputs exact main callback twice without native build', async () => {
  const compile = async () => (await compileModsAsync(withCandidate(IOSConfig.Scheme.withScheme(createConfig(env))), { projectRoot: mobileRoot, platforms: ['ios'], introspect: true }))._internal.modResults.ios.infoPlist;
  const first = await compile(), second = await compile();
  assert.deepEqual(first, second);
  assert.equal(first.IdoAlipayCandidateId, candidate.id);
  assert.ok(first.CFBundleURLTypes.some(t => t.CFBundleURLSchemes.includes('fcztcx')));
  assert.ok(first.CFBundleURLTypes.some(t => t.CFBundleURLSchemes.includes('fcztcx-alipay-pay')));
});

test('only the exact unnamed Expo root entry can be split into login and owned payment entries', () => {
  const config = createConfig(env);
  const input = IOSConfig.Scheme.setScheme(config, {});
  assert.deepEqual(input.CFBundleURLTypes, [{ CFBundleURLSchemes: ['fcztcx', 'fcztcx-alipay-pay', 'com.fcztcx.mobile'] }]);
  const info = configureInfoPlist(input, config);
  assert.deepEqual(info.CFBundleURLTypes, [{ CFBundleURLSchemes: ['fcztcx', 'com.fcztcx.mobile'] },
    { CFBundleURLName: 'ido.alipay.payment', CFBundleURLSchemes: ['fcztcx-alipay-pay'] }]);
  assert.deepEqual(configureInfoPlist(info, config), info);
  for (const entry of [
    { ...input.CFBundleURLTypes[0], CFBundleURLName: 'foreign' },
    { ...input.CFBundleURLTypes[0], CFBundleURLRole: 'Editor' },
    { CFBundleURLSchemes: [candidate.paymentScheme] },
    { CFBundleURLSchemes: [candidate.loginScheme, candidate.paymentScheme, 'com.foreign.app'] },
    { CFBundleURLName: 'ido.alipay.payment', CFBundleURLSchemes: [candidate.paymentScheme, 'foreign'] },
  ]) assert.throws(() => configureInfoPlist({ CFBundleURLTypes: [entry] }, config), /ALIPAY_CALLBACK_CONFLICT/u);
});

test('actual Expo CLI introspection completes twice with a single owned payment scheme and unchanged login', () => {
  const introspect = () => {
    const result = spawnSync(process.execPath, [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'], {
      cwd: mobileRoot, env: { ...process.env, ...env, EXPO_OFFLINE: '1', EXPO_NO_TELEMETRY: '1' },
      encoding: 'utf8', timeout: 45000, maxBuffer: 4 * 1024 * 1024,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    const config = JSON.parse(result.stdout), info = config._internal.modResults.ios.infoPlist;
    assert.deepEqual(config.scheme, [candidate.loginScheme, candidate.paymentScheme]);
    assert.equal(info.IdoAlipayCandidateId, candidate.id);
    assert.equal(info.IdoAlipayCandidateProductionEligible, false);
    assert.equal(info.IdoAlipayCallbackScheme, candidate.paymentScheme);
    const all = info.CFBundleURLTypes.flatMap(t => t.CFBundleURLSchemes);
    assert.equal(all.filter(s => s === candidate.paymentScheme).length, 1);
    assert.ok(all.includes(candidate.loginScheme));
    assert.ok(all.includes(candidate.bundleId));
    assert.deepEqual(info.CFBundleURLTypes.find(t => t.CFBundleURLSchemes.includes(candidate.paymentScheme)),
      { CFBundleURLName: 'ido.alipay.payment', CFBundleURLSchemes: [candidate.paymentScheme] });
    return info;
  };
  assert.deepEqual(introspect(), introspect());
});

test('runtime requires matching native candidate, API and platform, with no construction side effects', async () => {
  let clock = now, consent = false, binding = 'main-synthetic-session-0001', calls = 0;
  const options = { module: { configuration: () => nativeConfig, pay: async () => { calls++; throw Error('Unexpected pay'); } },
    platform: 'ios', apiBaseUrl: candidate.apiBaseUrl, binding, currentSessionBinding: () => binding,
    privacyAccepted: () => consent, now: () => clock,
    client: { request() { throw Error('Unexpected request'); }, requestWithMetadata() { throw Error('Unexpected write'); } } };
  const runtime = createMainAlipayRuntime(options);
  assert.equal(runtime.wechatpay, undefined);
  assert.equal(runtime.adapter.availability('alipay').status, 'unavailable');
  consent = true; assert.equal(runtime.adapter.availability('alipay').status, 'available');
  assert.equal(runtime.adapter.availability('wechatpay').status, 'unavailable');
  binding = 'changed-session-binding'; assert.equal(runtime.adapter.availability('alipay').status, 'unavailable');
  binding = options.binding; clock = Date.parse(candidate.expiresAt);
  assert.equal(runtime.adapter.availability('alipay').status, 'unavailable');
  assert.equal((await runtime.adapter.launchAlipay({})).status, 'unavailable');
  clock = now;
  for (const changes of [{ module: null }, { platform: 'android' }, { platform: 'web' }, { apiBaseUrl: 'https://other.example' },
    { module: { ...options.module, configuration: () => ({ ...nativeConfig, bundleId: 'com.fcztcx.spike.alipay.release' }) } }]) {
    assert.equal(createMainAlipayRuntime({ ...options, ...changes }), paymentRuntime);
  }
  assert.equal(calls, 0);
  assert.equal(candidateRuntimeAllowed(nativeConfig, 'ios', candidate.apiBaseUrl, Date.parse(candidate.expiresAt)), false);
});

test('source admission keeps registry unapproved and requires exact accepted scope and original native bytes', async () => {
  const registry = JSON.parse(await readFile(new URL('../../../config/mobile-sdk-registry.json', import.meta.url), 'utf8'));
  const capability = registry.capabilities.find(c => c.id === 'alipay-app-sdk');
  assert.equal(capability.status, 'spike-required');
  assert.equal(await admittedAlipayInternalSource(root, mobileRoot, capability, now), true);
  for (const changed of [{ ...capability, id: 'wechat-open-sdk' }, { ...capability, status: 'approved' },
    { ...capability, internalCandidateException: { ...capability.internalCandidateException, productionEligible: true } },
    { ...capability, ownedModulePath: 'modules/other' }]) assert.equal(await admittedAlipayInternalSource(root, mobileRoot, changed, now), false);
  assert.equal(await admittedAlipayInternalSource(root, mobileRoot, capability, Date.parse(candidate.expiresAt)), false);
});

test('tampered native source or an additional Android implementation loses candidate admission', async () => {
  const parent = path.join(root, '.tmp/alipay-candidate-guard'); await mkdir(parent, { recursive: true });
  const fixture = await mkdtemp(path.join(parent, 'case-')), mobile = path.join(fixture, 'apps/mobile');
  const relative = path.relative(parent, fixture);
  if (!relative.startsWith('case-') || relative.includes(path.sep)) throw Error('Unsafe fixture cleanup');
  try {
    await mkdir(mobile, { recursive: true });
    await cp(path.join(mobileRoot, 'config'), path.join(mobile, 'config'), { recursive: true });
    await cp(path.join(mobileRoot, 'modules/alipay'), path.join(mobile, 'modules/alipay'), { recursive: true });
    await mkdir(path.join(fixture, 'docs/adr'), { recursive: true });
    const registry = JSON.parse(await readFile(path.join(root, 'config/mobile-sdk-registry.json'), 'utf8'));
    const capability = registry.capabilities.find(c => c.id === 'alipay-app-sdk');
    await cp(path.join(root, capability.internalCandidateException.adr), path.join(fixture, capability.internalCandidateException.adr));
    assert.equal(await admittedAlipayInternalSource(fixture, mobile, capability, now), true);
    await writeFile(path.join(mobile, 'modules/alipay/ios/IdoAlipayModule.swift'), '// changed candidate native bytes');
    assert.equal(await admittedAlipayInternalSource(fixture, mobile, capability, now), false);
    await cp(path.join(mobileRoot, 'modules/alipay/ios/IdoAlipayModule.swift'), path.join(mobile, 'modules/alipay/ios/IdoAlipayModule.swift'));
    await mkdir(path.join(mobile, 'modules/alipay/android'));
    await writeFile(path.join(mobile, 'modules/alipay/android/unreviewed.kt'), '// forbidden');
    assert.equal(await admittedAlipayInternalSource(fixture, mobile, capability, now), false);
  } finally {
    await rm(fixture, { recursive: true, force: true });
  }
});

test('only the exact native payment return is excluded from consumer navigation', () => {
  assert.equal(isAlipayCandidateReturn('fcztcx-alipay-pay://safepay?opaque=synthetic'), true);
  for (const url of ['fcztcx://oauth/callback', 'fcztcx-alipay-pay://other', 'fcztcx-alipay-pay://user@safepay',
    'fcztcx-alipay-pay://safepay/orders', 'fcztcx-alipay-pay://safepay#paid', 'https://safepay']) assert.equal(isAlipayCandidateReturn(url), false);
});
