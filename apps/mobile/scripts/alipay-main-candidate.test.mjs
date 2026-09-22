import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile, access } from 'node:fs/promises';
import { candidate, candidateForBuild, candidateRuntimeAllowed } from '../config/alipay-main-candidate.cjs';
const eas = JSON.parse(await readFile(new URL('../eas.json', import.meta.url), 'utf8'));
const env = eas.build['internal-release'].env;
Object.assign(process.env, env);
const { createConfig } = await import('../app.config.mjs');

test('ordinary internal release supports both platforms without the expired Alipay bridge', async () => {
  const config = createConfig(env);
  assert.deepEqual(config.platforms, ['ios', 'android']);
  assert.equal(config.scheme, 'fcztcx');
  assert.equal(config.extra.alipayMainCandidate, undefined);
  assert.equal(candidateForBuild(env), null);
  assert.deepEqual(config.plugins, [['expo-secure-store', { configureAndroidBackup: true }]]);
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(pkg.expo.autolinking.exclude.includes('@fcztcx/alipay-internal-candidate'));
  await assert.rejects(access(new URL('../modules/alipay', import.meta.url)));
});

test('candidate expiry remains enforced at build and runtime boundaries', () => {
  const expired = { ...env, IDO_ALIPAY_MAIN_CANDIDATE: candidate.id, EAS_BUILD_PROFILE: 'internal-release', EAS_BUILD_PLATFORM: 'ios' };
  assert.throws(() => candidateForBuild(expired, Date.parse(candidate.expiresAt)), /ALIPAY_MAIN_CANDIDATE_DENIED/);
  assert.throws(() => candidateForBuild(expired, Date.parse(candidate.expiresAt) + 1), /ALIPAY_MAIN_CANDIDATE_DENIED/);
  assert.equal(candidateRuntimeAllowed({ candidateId: candidate.id, bundleId: candidate.bundleId,
    paymentScheme: candidate.paymentScheme, expiresAt: candidate.expiresAt }, 'ios', candidate.apiBaseUrl, Date.parse(candidate.expiresAt)), false);
});
