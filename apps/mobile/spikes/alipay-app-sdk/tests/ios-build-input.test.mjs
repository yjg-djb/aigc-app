import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createConfig } from '../app.config.mjs';
import { assertIosBuildInput } from '../buildConfiguration.cjs';
import { resolveSpikeConfiguration } from '../configuration.cjs';

const input = { environment: 'release-evidence', apiBaseUrl: 'https://api.example.test',
  oidcIssuer: 'https://auth.example.test/realms/spike', oidcRegistrationVerified: true, alipay: null };
const binding = { owner: 'ido_pp', projectId: '12345678-abcd-abcd-abcd-123456789012' };
const eas = JSON.parse(await readFile(new URL('../eas.json', import.meta.url), 'utf8'));
const profile = eas.build['alipay-ios-release'];

test('prepared source never reuses the consumer EAS identity or enables an unverified login', () => {
  assert.equal(createConfig(input).extra.eas, undefined);
  assert.throws(() => assertIosBuildInput(createConfig(input), profile, resolveSpikeConfiguration(input)));
  for (const value of [{ ...binding, owner: 'other' }, { ...binding, privateKey: 'invalid' },
    { ...binding, projectId: 'e7b675bc-a14b-4ff1-9f91-4cfaf08562d3' }, { ...binding, projectId: 'invalid' }]) {
    assert.throws(() => createConfig(input, value));
  }
  assert.throws(() => createConfig({ ...input, environment: 'development' }, binding));
  assert.throws(() => assertIosBuildInput(createConfig(input, binding), profile,
    resolveSpikeConfiguration({ ...input, oidcRegistrationVerified: false })));
});

test('only the internal signed Release profile passes input checks, never grants build/payment authority', () => {
  const config = createConfig(input, binding), scope = resolveSpikeConfiguration(input);
  assert.deepEqual(assertIosBuildInput(config, profile, scope),
    { inputValidated: true, buildAuthorized: false, nativeBuild: false, paymentAuthorized: false });
  for (const alter of [p => { p.distribution = 'store'; }, p => { p.developmentClient = true; },
    p => { p.ios.simulator = true; }, p => { p.ios.buildConfiguration = 'Debug'; },
    p => { p.autoIncrement = true; }, p => { p.credentialsSource = 'local'; }]) {
    const changed = structuredClone(profile); alter(changed);
    assert.throws(() => assertIosBuildInput(config, changed, scope));
  }
  assert.deepEqual(Object.keys(eas.build), ['alipay-ios-release']);
  assert.equal(eas.submit, undefined);
});
