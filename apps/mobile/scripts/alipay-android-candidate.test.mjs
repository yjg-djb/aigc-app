import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { candidate, androidCandidateForBuild, androidCandidateRuntimeAllowed, assertAndroidCandidateManifest, assertAndroidCandidateExpoConfig } from '../config/alipay-android-candidate.cjs';
import plugin from '../plugins/withAlipayAndroidCandidate.cjs';
const { configureAndroidManifest } = plugin;
const eas = JSON.parse(await readFile(new URL('../eas.json', import.meta.url), 'utf8'));
const env = eas.build['internal-video-android'].env;
Object.assign(process.env, env);
const { createConfig } = await import('../app.config.mjs');
const native = { candidateId: candidate.id, applicationId: candidate.applicationId, expiresAt: candidate.expiresAt };
const now = Date.parse(candidate.acceptedAt) + 1000;
const lock = JSON.parse(await readFile(new URL('../modules/alipay-android/android-sdk-lock.json', import.meta.url), 'utf8'));
const kotlin = await readFile(new URL('../modules/alipay-android/android/src/main/java/com/fcztcx/alipay/IdoAlipayModule.kt', import.meta.url), 'utf8');

test('the Android profile composes an Android-only config with the Android plugin and no payment scheme', () => {
  const config = createConfig(env);
  assert.deepEqual(config.platforms, ['android']); assert.equal(config.scheme, 'fcztcx');
  assert.equal(config.extra.alipayAndroidCandidate.id, candidate.id); assert.equal(config.extra.alipayMainCandidate, undefined);
  assert.ok(config.plugins.includes('./plugins/withAlipayAndroidCandidate.cjs'));
  assert.equal(assertAndroidCandidateExpoConfig(config, now), candidate);
  assert.equal(androidCandidateRuntimeAllowed(native, 'android', candidate.apiBaseUrl, now), true);
});

test('the manifest, SDK lock and native constants agree exactly', () => {
  assert.equal(lock.version, candidate.sdkVersion); assert.equal(lock.aarSha256, candidate.sdkArchiveSha256);
  assert.ok(kotlin.includes(`private const val CANDIDATE_ID = "${candidate.id}"`));
  assert.ok(kotlin.includes(`private const val EXPIRES_AT = "${candidate.expiresAt}"`));
  assert.ok(kotlin.includes(`private const val ACCEPTED_EPOCH_SECONDS = ${Date.parse(candidate.acceptedAt) / 1000}L`));
  assert.ok(kotlin.includes(`private const val EXPIRES_EPOCH_SECONDS = ${Date.parse(candidate.expiresAt) / 1000}L`));
  assert.equal(kotlin.includes('java.time'), false); // Unavailable below API 26 without desugaring.
});

test('fixed window rejects pre-acceptance, deadline and renewal tampering', () => {
  for (const time of [Date.parse(candidate.acceptedAt) - 1, Date.parse(candidate.expiresAt), Date.parse(candidate.expiresAt) + 1]) {
    assert.throws(() => androidCandidateForBuild(env, time)); assert.equal(androidCandidateRuntimeAllowed(native, 'android', candidate.apiBaseUrl, time), false);
  }
  for (const changed of [{ expiresAt: '2027-01-01T00:00:00.000Z' }, { productionEligible: true }, { platform: 'ios' }, { applicationId: 'com.other.app' },
    { sdkArchiveSha256: '0'.repeat(64) }, { alipay: { ...candidate.alipay, sellerId: '2088000000000000' } }, { profile: 'internal-release' }]) {
    assert.throws(() => assertAndroidCandidateManifest({ ...candidate, ...changed }, now), /ALIPAY_ANDROID_CANDIDATE_DENIED/);
  }
});

test('iOS, production, development, combined candidates and other identities fail closed', () => {
  assert.equal(androidCandidateForBuild({ ...env, IDO_ALIPAY_ANDROID_CANDIDATE: '' }, now), null);
  for (const changed of [{ EAS_BUILD_PLATFORM: 'ios' }, { MOBILE_ENV: 'production' }, { EAS_BUILD_PROFILE: 'development' }, { MOBILE_DEVELOPMENT_CLIENT: 'true' },
    { IDO_ALIPAY_MAIN_CANDIDATE: 'alipay-ios-internal-20261206-v1' }, { MOBILE_ANDROID_APPLICATION_ID: 'com.other.app' },
    { EXPO_PUBLIC_API_BASE_URL: 'https://other.invalid' }, { IDO_ALIPAY_ANDROID_CANDIDATE: 'alipay-android-internal-20260101-v1' }]) {
    assert.throws(() => androidCandidateForBuild({ ...env, ...changed }, now), JSON.stringify(changed));
  }
  for (const value of [null, {}, { ...native, candidateId: 'other' }, { ...native, applicationId: 'com.other.app' }, { ...native, expiresAt: '2027-01-01T00:00:00.000Z' }]) {
    assert.equal(androidCandidateRuntimeAllowed(value, 'android', candidate.apiBaseUrl, now), false);
  }
  assert.equal(androidCandidateRuntimeAllowed(native, 'ios', candidate.apiBaseUrl, now), false);
  assert.equal(androidCandidateRuntimeAllowed(native, 'android', 'https://other.invalid', now), false);
});

test('the plugin writes exactly the four native markers, is idempotent and refuses conflicts', () => {
  const config = createConfig(env);
  const manifest = () => ({ manifest: { application: [{ $: { 'android:name': '.MainApplication' } }] } });
  const once = configureAndroidManifest(manifest(), config);
  const meta = once.manifest.application[0]['meta-data'].map(item => [item.$['android:name'], item.$['android:value']]);
  assert.deepEqual(meta, [['com.fcztcx.alipay.CANDIDATE_ID', candidate.id], ['com.fcztcx.alipay.ENVIRONMENT', 'staging'],
    ['com.fcztcx.alipay.PRODUCTION_ELIGIBLE', 'false'], ['com.fcztcx.alipay.EXPIRES_AT', candidate.expiresAt]]);
  assert.deepEqual(configureAndroidManifest(once, config), once);
  for (const [name, value] of [['com.fcztcx.alipay.CANDIDATE_ID', 'other'], ['com.fcztcx.alipay.PRODUCTION_ELIGIBLE', 'true'], ['com.fcztcx.alipay.EXTRA', 'x']]) {
    const conflicted = manifest(); conflicted.manifest.application[0]['meta-data'] = [{ $: { 'android:name': name, 'android:value': value } }];
    assert.throws(() => configureAndroidManifest(conflicted, config), /ALIPAY_ANDROID_MANIFEST_CONFLICT/);
  }
  assert.throws(() => configureAndroidManifest(manifest(), { ...config, platforms: ['ios', 'android'] }), /ALIPAY_ANDROID_CANDIDATE_DENIED/);
});
