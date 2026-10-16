import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import candidateModule from '../config/wechat-candidate.cjs';
import plugin from '../plugins/withWechatCandidate.cjs';
import { createWechatpayCandidateAdapter } from '../src/createWechatpayCandidateAdapter.ts';
import { verifySdk } from '../modules/wechat/ios/verify-sdk.mjs';

const { manifest, assertWechatCandidate, wechatRuntimeAllowed } = candidateModule;
const { configureInfoPlist, configureEntitlements, configureAndroidManifest } = plugin;
// Synthetic registration: real AppID, merchant and Universal Link arrive with the admission ADR.
const candidate = Object.freeze({ ...manifest, id: 'wechat-internal-20261020-v1', status: 'accepted-internal-candidate-only', appId: 'wx0123456789abcdef',
  merchantId: '1900000001', universalLink: 'https://staging.fcztcx.com/wechat-link/', acceptedAt: '2026-10-20T00:00:00.000Z',
  expiresAt: '2026-10-27T00:00:00.000Z', adr: 'docs/adr/ADR-0012-synthetic.md' });
const now = Date.parse('2026-10-21T00:00:00.000Z');

test('the pending spike manifest can never admit a build', () => {
  assert.throws(() => assertWechatCandidate(manifest, now), /WECHAT_CANDIDATE_DENIED/);
  assert.throws(() => configureInfoPlist({}, manifest), /WECHAT_CANDIDATE_DENIED/);
  assert.throws(() => plugin({ name: 'x' }, manifest), /WECHAT_CANDIDATE_DENIED/);
});

test('a complete registration is accepted only inside a fixed seven-day window and with exact identities', () => {
  assert.equal(assertWechatCandidate(candidate, now), candidate);
  for (const changed of [{ appId: 'wxBAD' }, { merchantId: 'abc' }, { universalLink: 'https://other.example/wechat-link/' }, { universalLink: 'http://staging.fcztcx.com/wechat-link/' },
    { productionEligible: true }, { bundleId: 'com.other' }, { teamId: 'OTHER' }, { expiresAt: '2026-11-27T00:00:00.000Z' },
    { iosSdk: { ...candidate.iosSdk, archiveSha256: '0'.repeat(64) } }, { androidSdk: { ...candidate.androidSdk, aarSha256: '0'.repeat(64) } }]) {
    assert.throws(() => assertWechatCandidate({ ...candidate, ...changed }, now), /WECHAT_CANDIDATE_DENIED/, JSON.stringify(changed));
  }
  for (const time of [Date.parse(candidate.acceptedAt) - 1, Date.parse(candidate.expiresAt)]) assert.throws(() => assertWechatCandidate(candidate, time));
  const ios = { candidateId: candidate.id, bundleId: 'com.fcztcx.mobile', appId: candidate.appId, expiresAt: candidate.expiresAt };
  assert.equal(wechatRuntimeAllowed(candidate, ios, 'ios', candidate.apiBaseUrl, now), true);
  assert.equal(wechatRuntimeAllowed(candidate, { ...ios, appId: 'wxffffffffffffffff' }, 'ios', candidate.apiBaseUrl, now), false);
  assert.equal(wechatRuntimeAllowed(candidate, ios, 'android', candidate.apiBaseUrl, now), false);
  assert.equal(wechatRuntimeAllowed(candidate, {}, 'ios', candidate.apiBaseUrl, now), false);
});

test('iOS plist and entitlements add exactly the return scheme, query schemes, markers and associated domain', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const info = configureInfoPlist({ CFBundleURLTypes: [{ CFBundleURLSchemes: ['fcztcx', 'com.fcztcx.mobile'] }], LSApplicationQueriesSchemes: ['alipay'] }, candidate);
  assert.deepEqual(info.CFBundleURLTypes.at(-1), { CFBundleURLName: 'ido.wechat.payment', CFBundleURLSchemes: [candidate.appId] });
  assert.deepEqual(info.LSApplicationQueriesSchemes, ['alipay', 'weixin', 'weixinULAPI', 'weixinURLParamsAPI']);
  assert.equal(info.IdoWechatCandidateProductionEligible, false); assert.equal(info.IdoWechatUniversalLink, candidate.universalLink);
  assert.deepEqual(configureInfoPlist(info, candidate), info); // Repeatable.
  assert.throws(() => configureInfoPlist({ CFBundleURLTypes: [{ CFBundleURLSchemes: [candidate.appId, 'other'] }] }, candidate), /WECHAT_CALLBACK_CONFLICT/);
  assert.deepEqual(configureEntitlements({}, candidate)['com.apple.developer.associated-domains'], ['applinks:staging.fcztcx.com']);
});

test('Android manifest gets the five markers once and refuses conflicts', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const manifestXml = () => ({ manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] } });
  const once = configureAndroidManifest(manifestXml(), candidate);
  assert.deepEqual(once.manifest.application[0]['meta-data'].map(i => [i.$['android:name'], i.$['android:value']]), [
    ['com.fcztcx.wechat.CANDIDATE_ID', candidate.id], ['com.fcztcx.wechat.ENVIRONMENT', 'staging'], ['com.fcztcx.wechat.PRODUCTION_ELIGIBLE', 'false'],
    ['com.fcztcx.wechat.EXPIRES_AT', candidate.expiresAt], ['com.fcztcx.wechat.APP_ID', candidate.appId]]);
  assert.deepEqual(configureAndroidManifest(once, candidate), once);
  const conflicted = manifestXml(); conflicted.manifest.application[0]['meta-data'] = [{ $: { 'android:name': 'com.fcztcx.wechat.APP_ID', 'android:value': 'wxffffffffffffffff' } }];
  assert.throws(() => configureAndroidManifest(conflicted, candidate), /WECHAT_ANDROID_MANIFEST_CONFLICT/);
});

const attemptId = '5a000000-0000-4000-8000-000000000001', orderId = '5a000000-0000-4000-8000-000000000002', session = 'synthetic-wechat-spike-session';
function action(changes = {}) {
  const issued = now - 1000;
  return { version: 1, type: 'wechatpay_app', localPaymentId: attemptId, orderId, providerPaymentId: `1900000001:${attemptId.replaceAll('-', '')}`,
    issuedAt: new Date(issued).toISOString(), expiresAt: new Date(issued + 60_000).toISOString(),
    parameters: { appId: candidate.appId, partnerId: '1900000001', prepayId: 'wx201410272009395522657a690389285100', packageValue: 'Sign=WXPay',
      nonceStr: '5K8264ILTKCH16CQ2502SI8ZNMTM67VS', timeStamp: String(Math.floor(issued / 1000)), sign: 'A'.repeat(342) + '==' }, ...changes };
}
function adapter(result, overrides = {}) {
  const calls = [];
  const module = { async pay(...args) { calls.push(args); if (result instanceof Error) throw result; return result; } };
  return { calls, adapter: createWechatpayCandidateAdapter({ module, appId: candidate.appId, sessionBinding: session, currentSessionBinding: () => session,
    privacyAccepted: () => true, candidateAllowed: () => true, now: () => now, ...overrides }) };
}
const launch = (a, act = action()) => a.launchWechatpay({ provider: 'wechatpay', productKind: 'physical-order', orderId, attemptId, action: act });

test('adapter maps only consistent native observations and never claims payment', async () => {
  for (const [native, status] of [[{ status: 'returned', providerCode: '0' }, 'returned'], [{ status: 'cancelled', providerCode: '-2' }, 'cancelled'],
    [{ status: 'unknown', providerCode: '-1' }, 'unknown'], [{ status: 'unknown', providerCode: 'unknown' }, 'unknown'], [{ status: 'not-installed', providerCode: 'unknown' }, 'not-installed']]) {
    const f = adapter(native);
    assert.deepEqual(await launch(f.adapter), { status });
    assert.deepEqual(Object.keys(f.calls[0][0]).sort(), ['appId', 'nonceStr', 'packageValue', 'partnerId', 'prepayId', 'sign', 'timeStamp']);
    assert.equal(f.calls[0][2], true);
  }
  for (const native of [{ status: 'returned', providerCode: '-2' }, { status: 'cancelled', providerCode: '0' }, { status: 'not-installed', providerCode: '0' },
    { status: 'returned', providerCode: '0', extra: 'memo' }, null, []]) {
    await assert.rejects(launch(adapter(native).adapter), { code: 'WECHAT_NATIVE_RESPONSE_INVALID' });
  }
});

test('adapter refuses foreign, expired or tampered actions before the bridge and hides vendor errors', async () => {
  for (const act of [action({ parameters: { ...action().parameters, appId: 'wxffffffffffffffff' } }), action({ orderId: '5a000000-0000-4000-8000-000000000009' }),
    action({ providerPaymentId: 'other' }), action({ expiresAt: new Date(now + 2000).toISOString() }), action({ type: 'alipay_app' })]) {
    const f = adapter({ status: 'returned', providerCode: '0' });
    await assert.rejects(launch(f.adapter, act), { code: 'WECHAT_ACTION_INVALID' }); assert.equal(f.calls.length, 0);
  }
  await assert.rejects(launch(adapter(Object.assign(new Error('signed vendor detail'), { code: 'SECRET' })).adapter), { code: 'WECHAT_NATIVE_EXECUTION_FAILED' });
  const noConsent = adapter({ status: 'returned', providerCode: '0' }, { privacyAccepted: () => false });
  await assert.rejects(launch(noConsent.adapter), { code: 'WECHAT_PRIVACY_REQUIRED' });
  let binding = session;
  const switched = adapter({ status: 'returned', providerCode: '0' }, { currentSessionBinding: () => binding });
  binding = 'another-account-session-binding'; await assert.rejects(launch(switched.adapter), { code: 'PAYMENT_SESSION_CHANGED' });
  assert.deepEqual(adapter(null, { candidateAllowed: () => false }).adapter.availability('wechatpay'), { status: 'unavailable', capability: 'payment', reason: 'provider-unavailable' });
});

test('the iOS byte verifier accepts only the locked files', async () => {
  const lock = JSON.parse(await readFile(new URL('../modules/wechat/ios-sdk-lock.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(lock.files).length, 17);
  const root = await mkdtemp(path.join(os.tmpdir(), 'ido-wechat-sdk-')); t => t;
  try {
    const name = 'WechatOpenSDK.xcframework/Info.plist', bytes = Buffer.from('synthetic');
    await mkdir(path.join(root, 'WechatOpenSDK.xcframework'), { recursive: true }); await writeFile(path.join(root, name), bytes);
    const fake = { ...lock, files: { [name]: createHash('sha256').update(bytes).digest('hex') } };
    assert.deepEqual(await verifySdk(root, fake), { status: 'WECHAT_SDK_BYTES_VERIFIED', files: 1 });
    await writeFile(path.join(root, name), 'tampered');
    await assert.rejects(verifySdk(root, fake), /WECHAT_SDK_BYTES_INVALID/);
    await assert.rejects(verifySdk(root, { ...fake, version: '2.0.8' }), /WECHAT_SDK_BYTES_INVALID/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('native sources keep the pending candidate inert and pin the SDK used by the build files', async () => {
  const read = name => readFile(new URL('../modules/wechat/' + name, import.meta.url), 'utf8');
  const [kotlin, swift, gradle, podspec, androidLock, manifestXml] = await Promise.all([read('android/src/main/java/com/fcztcx/wechat/IdoWechatModule.kt'),
    read('ios/IdoWechatHandoff.swift'), read('android/build.gradle'), read('ios/IdoWechat.podspec'), read('android-sdk-lock.json'), read('android/src/main/AndroidManifest.xml')]);
  assert.ok(kotlin.includes('const val CANDIDATE_ID = "ADMISSION_PENDING"') && swift.includes('private static let candidateId = "ADMISSION_PENDING"'));
  assert.equal(kotlin.includes('java.time'), false);
  assert.ok(gradle.includes('sdkLock.aarSha256') && JSON.parse(androidLock).aarSha256 === candidate.androidSdk.aarSha256);
  assert.ok(podspec.includes("s.dependency 'WechatOpenSDK-XCFramework', '2.0.9'") && podspec.includes(candidate.iosSdk.archiveSha256));
  assert.ok(manifestXml.includes('android:name="${applicationId}.wxapi.WXPayEntryActivity"') && manifestXml.includes('<package android:name="com.tencent.mm" />'));
});
