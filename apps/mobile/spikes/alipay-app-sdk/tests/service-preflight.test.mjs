import assert from 'node:assert/strict';
import test from 'node:test';
import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runAlipayServicePreflight } from '../registration/servicePreflight.mjs';
import { MOBILE_RUNTIME_COMPATIBILITY as compatibility } from '../../../src/shared/api/runtimeCompatibility.ts';

const api = 'https://payments.example.test/app-api';
const issuer = 'https://login.example.test/realms/isolated';
const blank = { environment: 'development', apiBaseUrl: null, oidcIssuer: null, oidcRegistrationVerified: false, alipay: null };
const input = { ...blank, apiBaseUrl: api, oidcIssuer: issuer };
const publicKey = { ...generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'jwk' }), kid: 'isolated-rsa', alg: 'RS256', use: 'sig' };
function fixture(change = () => {}) {
  const health = { ok: true, runtimeMode: 'staging', configured: { postgres: true, identity: true, image: false },
    alipay: { configured: true, provider: 'alipay', contract: 'alipay-server-v1', workerReady: true, stopping: false },
    apiContractVersion: compatibility.apiContractVersion, releaseSha: 'a'.repeat(40),
    expectedSchemaVersion: compatibility.databaseSchemaVersion, paymentConfigured: true, refundConfigured: true };
  const readiness = { ok: true, status: 'ready', inFlightRequests: 0, releaseSha: health.releaseSha,
    alipay: structuredClone(health.alipay),
    expectedSchemaVersion: health.expectedSchemaVersion, databaseSchemaVersion: health.expectedSchemaVersion, schemaCompatible: true };
  const discovery = { issuer, response_types_supported: ['code'], code_challenge_methods_supported: ['S256'],
    authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`,
    revocation_endpoint: `${issuer}/revoke`, end_session_endpoint: `${issuer}/logout`, jwks_uri: `${issuer}/certs` };
  const jwks = { keys: [structuredClone(publicKey)] };
  change({ health, readiness, discovery, jwks });
  const calls = [];
  const bodies = new Map([[`${api}/api/health`, health], [`${api}/api/health/ready`, readiness],
    [`${api}/api/account`, null], [`${issuer}/.well-known/openid-configuration`, discovery], [`${issuer}/certs`, jwks]]);
  const read = async url => {
    calls.push(url); assert.ok(bodies.has(url), `Unexpected public URL: ${url}`);
    return { status: url.endsWith('/api/account') ? 401 : 200, requestId: 'public-request-123', body: bodies.get(url) };
  };
  return { calls, read };
}
const probe = (result, name) => result.probes.find(item => item.name === name);

test('public probes check both isolated profiles without authorizing login, registration or payment', async () => {
  for (const environment of ['development', 'release-evidence']) {
    const { read, calls } = fixture();
    const result = await runAlipayServicePreflight({ ...input, environment, oidcRegistrationVerified: true,
      alipay: { appId: '2026000000000000', sellerId: '2088000000000000',
        notifyUrl: `${api}/api/payments/provider-events/alipay`, testPaymentAuthorized: true } }, read);
    assert.equal(result.status, 'passed');
    assert.deepEqual(calls, [`${api}/api/health`, `${api}/api/health/ready`, `${api}/api/account`,
      `${issuer}/.well-known/openid-configuration`, `${issuer}/certs`]);
    const suffix = environment === 'development' ? '' : '-release';
    assert.equal(result.requiredClient.clientId, `ido-alipay-spike${suffix}`);
    assert.equal(result.requiredClient.redirectUri, `ido-alipay-spike${suffix}://oauth/callback`);
    assert.equal(result.requiredClient.applicationId, `com.fcztcx.spike.alipay${suffix ? '.release' : ''}`);
    for (const flag of ['clientRegistrationVerified', 'alipayRuntimeVerified', 'paymentAuthorized', 'productionEligible']) assert.equal(result[flag], false);
    assert.equal(probe(result, 'reported-payment-and-refund-config').code, 'GENERIC_PAYMENT_FLAGS_REPORTED');
    assert.equal(probe(result, 'alipay-worker').code, 'ALIPAY_WORKER_REPORTED_READY');
    assert.equal(result.observed.alipayWorkerReady, true);
    assert.equal(result.observed.refundSigningAllowed, null);
    assert.ok(result.pending.includes('current-signer-refund-policy-and-amount-limit'));
    assert.ok(result.pending.includes('expected-deployment-source-and-payment-routes'));
    assert.equal(JSON.stringify(result).includes(publicKey.n), false);
  }
});

test('generic payment flags cannot substitute for Alipay readiness in both public snapshots', async () => {
  const invalid = [undefined, null, {}, [],
    { configured: false },
    { configured: true, provider: 'stripe', contract: 'alipay-server-v1', workerReady: true, stopping: false },
    { configured: true, provider: 'alipay', contract: 'future-contract', workerReady: true, stopping: false },
    { configured: true, provider: 'alipay', contract: 'alipay-server-v1', workerReady: false, stopping: false },
    { configured: true, provider: 'alipay', contract: 'alipay-server-v1', workerReady: 'true', stopping: false },
    { configured: true, provider: 'alipay', contract: 'alipay-server-v1', workerReady: true, stopping: true },
    { configured: true, provider: 'alipay', contract: 'alipay-server-v1', workerReady: true },
  ];
  for (const snapshot of ['health', 'readiness']) for (const value of invalid) {
    const { read } = fixture(bodies => { bodies[snapshot].alipay = value; });
    const result = await runAlipayServicePreflight(input, read);
    assert.equal(result.status, 'blocked', `${snapshot}: ${JSON.stringify(value)}`);
    assert.equal(probe(result, 'alipay-worker').code, 'ALIPAY_WORKER_NOT_VERIFIED');
    assert.equal(result.observed.alipayWorkerReady, false);
    assert.equal(result.observed.refundSigningAllowed, null);
  }
});

test('missing payment configuration, runtime drift and inconsistent schemas cannot pass', async () => {
  const cases = [
    [({ health }) => { health.paymentConfigured = false; }, 'reported-payment-and-refund-config', 'PAYMENT_OR_REFUND_NOT_CONFIGURED'],
    [({ health }) => { health.refundConfigured = false; }, 'reported-payment-and-refund-config', 'PAYMENT_OR_REFUND_NOT_CONFIGURED'],
    [({ health }) => { delete health.paymentConfigured; }, 'api-health', 'PAYMENT_FLAGS_MISSING'],
    [({ health }) => { health.runtimeMode = 'production'; }, 'api-health', 'ISOLATED_STAGING_RUNTIME_REQUIRED'],
    [({ health }) => { health.configured.postgres = false; }, 'api-health', 'API_DEPENDENCIES_NOT_READY'],
    [({ health }) => { health.apiContractVersion = '2026-01-01-b1'; }, 'api-readiness', 'API_CONTRACT_MISMATCH'],
    [({ readiness }) => { readiness.releaseSha = 'b'.repeat(40); }, 'api-readiness', 'RELEASE_SHA_MISSING'],
    [({ readiness }) => { readiness.databaseSchemaVersion = '0000_unreviewed'; }, 'api-readiness', 'SCHEMA_NOT_VERIFIED'],
  ];
  for (const [change, name, code] of cases) {
    const { read, calls } = fixture(change);
    const result = await runAlipayServicePreflight(input, read);
    assert.equal(result.status, 'blocked'); assert.equal(probe(result, name).code, code);
    assert.equal(probe(result, 'oidc-jwks').status, 'passed'); assert.equal(calls.length, 5);
  }
});

test('untrusted discovery endpoints and incompatible verification keys are rejected', async () => {
  for (const change of [
    ({ discovery }) => { discovery.jwks_uri = 'https://foreign.example.test/certs'; },
    ({ discovery }) => { discovery.issuer = 'https://foreign.example.test'; },
    ({ discovery }) => { discovery.code_challenge_methods_supported = ['plain']; },
  ]) {
    const { read, calls } = fixture(change);
    const result = await runAlipayServicePreflight(input, read);
    assert.equal(probe(result, 'oidc-discovery').status, 'blocked'); assert.equal(calls.length, 4);
    assert.equal(probe(result, 'oidc-jwks').code, 'DISCOVERY_PREREQUISITE_BLOCKED');
  }
  for (const change of [
    ({ jwks }) => { jwks.keys[0].d = 'synthetic-private-marker'; },
    ({ jwks }) => { jwks.keys.push(structuredClone(jwks.keys[0])); },
    ({ jwks }) => { jwks.keys[0].n = 'invalid'; },
  ]) {
    const { read } = fixture(change);
    const result = await runAlipayServicePreflight(input, read);
    assert.equal(probe(result, 'oidc-jwks').status, 'blocked');
    assert.equal(JSON.stringify(result).includes('synthetic-private-marker'), false);
  }
});

test('errors and malformed runtime identifiers do not leak response or connection data', async () => {
  const marker = 'synthetic-private-marker';
  const result = await runAlipayServicePreflight(input, async () => { throw new Error(marker); });
  assert.equal(result.status, 'blocked'); assert.equal(JSON.stringify(result).includes(marker), false);
  const { read } = fixture(({ health }) => { health.releaseSha = marker; });
  const invalid = await runAlipayServicePreflight(input, read);
  assert.equal(invalid.observed.releaseSha, null); assert.equal(invalid.status, 'blocked');
  assert.equal(JSON.stringify(invalid).includes(marker), false);
  const badRequest = await runAlipayServicePreflight(input, async url => ({ ...await fixture().read(url), requestId: 'Bearer synthetic-secret' }));
  assert.equal(probe(badRequest, 'api-health').code, 'REQUEST_ID_MISSING');
  assert.equal(JSON.stringify(badRequest).includes('synthetic-secret'), false);
});

test('HTTP status must match and anonymous account access must be denied', async () => {
  for (const status of [200, 302, 403, 500]) {
    const { read } = fixture();
    const result = await runAlipayServicePreflight(input, async url => {
      const response = await read(url);
      return url.endsWith('/api/account') ? { ...response, status } : response;
    });
    assert.equal(result.status, 'blocked');
    assert.equal(probe(result, 'anonymous-account').code, 'UNEXPECTED_HTTP_STATUS');
  }
});

test('blank configuration makes no requests and invalid public input rejects before networking', async () => {
  let count = 0;
  const read = async () => { count++; throw new Error('Network should not run'); };
  const result = await runAlipayServicePreflight(blank, read);
  assert.equal(result.status, 'blocked');
  assert.deepEqual(result.probes.map(item => item.code), ['API_BASE_URL_MISSING', 'OIDC_ISSUER_MISSING']);
  for (const value of [{ ...input, secret: 'synthetic-private-marker' }, { ...input, apiBaseUrl: 'http://unsafe.example.test' },
    { ...input, apiBaseUrl: `${api}?token=synthetic-private-marker` }]) await assert.rejects(() => runAlipayServicePreflight(value, read));
  assert.equal(count, 0);
});

test('CLI uses only explicit public input and redacts malformed or oversized files', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'alipay-service-preflight-'));
  const file = path.join(root, 'public.json');
  const cli = fileURLToPath(new URL('../scripts/verify-service-readiness.mjs', import.meta.url));
  const run = () => spawnSync(process.execPath, [cli, file], { encoding: 'utf8', windowsHide: true, timeout: 10000,
    env: { ...process.env, EXPO_PUBLIC_API_BASE_URL: api, EXPO_PUBLIC_OIDC_ISSUER: issuer } });
  try {
    writeFileSync(file, JSON.stringify(blank));
    const empty = run(); assert.equal(empty.status, 2, empty.stderr);
    assert.equal(JSON.parse(empty.stdout).target.apiBaseUrl, null);
    const marker = 'synthetic-private-marker';
    for (const data of [`{"secret":"${marker}",`, JSON.stringify({ secret: marker }), marker.repeat(5000)]) {
      writeFileSync(file, data); const rejected = run(); assert.equal(rejected.status, 1, rejected.stderr);
      assert.deepEqual(JSON.parse(rejected.stderr), { status: 'blocked', code: 'PUBLIC_PAYMENT_PREFLIGHT_REJECTED' });
      assert.equal(`${rejected.stdout}${rejected.stderr}`.includes(marker), false);
      assert.equal(`${rejected.stdout}${rejected.stderr}`.includes(root), false);
    }
  } finally {
    const actual = realpathSync(root);
    assert.equal(actual.toLowerCase(), path.resolve(root).toLowerCase());
    assert.equal(path.dirname(actual).toLowerCase(), realpathSync(tmpdir()).toLowerCase());
    assert.ok(path.basename(actual).startsWith('alipay-service-preflight-'));
    rmSync(actual, { recursive: true, force: true });
  }
});
