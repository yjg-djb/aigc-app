import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectDesignerOrderOfflineConfiguration } from '../../server/candidates/designer-order-offline-check.ts';
import { ossPrivateStorageIdentity } from '../../server/context/ai-private-storage-identity.ts';

const overlay = JSON.parse(readFileSync(new URL('../../ops/designer-orders/runtime-overlay.json', import.meta.url), 'utf8'));
const identity = ossPrivateStorageIdentity({ region: 'cn-shenzhen', bucket: 'synthetic-private-orders', expectedBucketOwner: '1234567890123456' });
const privateEnvironment = {
  DESIGNER_ORDERS_DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:1/orders',
  DESIGNER_ORDERS_OIDC_ISSUER_URL: 'https://identity.synthetic.invalid/consumer',
  DESIGNER_ORDERS_OIDC_AUDIENCE: 'consumer-orders',
  DESIGNER_ORDERS_OIDC_JWKS_URL: 'https://identity.synthetic.invalid/consumer/keys',
  DESIGNER_ORDERS_STORAGE_IDENTITY: identity, AGENT_APP_STORAGE_IDENTITY: identity,
  DESIGNER_ORDERS_OSS_BUCKET: 'synthetic-private-orders',
  DESIGNER_ORDERS_OSS_EXPECTED_OWNER: '1234567890123456',
  DESIGNER_ORDERS_OSS_INTERNAL: 'true',
  DESIGNER_ORDERS_OSS_TIMEOUT_MS: '30000',
  DESIGNER_ORDERS_OSS_ACCESS_KEY_ID: 'syntheticAccessKey',
  DESIGNER_ORDERS_OSS_SECRET_ACCESS_KEY: 'syntheticSecretAccessKey',
};
const environment = () => ({ ...overlay.fixedEnvironment, ...privateEnvironment });

test('the shipped overlay and synthetic private inputs pass the real offline gates only', () => {
  assert.equal(overlay.standaloneRuntime, false);
  assert.deepEqual([...overlay.requiredPrivateEnvironment].sort(), Object.keys(privateEnvironment).sort());
  for (const key of overlay.requiredPrivateEnvironment) assert.equal(Object.hasOwn(overlay.fixedEnvironment, key), false);
  const report = inspectDesignerOrderOfflineConfiguration(environment());
  assert.equal(report.status, 'configuration_valid');
  assert.equal(report.hostProfileStatus, 'configuration_valid');
  assert.equal(report.releaseReady, false);
  assert.equal(report.networkRequests, 0);
  assert.equal(report.workersStarted, false);
  assert.ok(report.externalChecks.every(item => item.status === 'not_checked'));
  assert.ok(!JSON.stringify(report).includes('syntheticSecretAccessKey'));
});
test('the overlay alone and every missing private input fail closed', () => {
  assert.equal(inspectDesignerOrderOfflineConfiguration(overlay.fixedEnvironment).status, 'blocked');
  for (const key of overlay.requiredPrivateEnvironment) {
    const env = environment(); delete env[key];
    assert.equal(inspectDesignerOrderOfflineConfiguration(env).status, 'blocked', key);
  }
});
test('cross-storage delivery, wrong schema and unsafe worker settings are refused', () => {
  for (const [key, value] of [
    ['AGENT_APP_STORAGE_IDENTITY', 'oss-v1:' + '0'.repeat(64)],
    ['APP_SCHEMA_VERSION', '0123_management_account_domains'],
    ['AI_ENGINE_REAL_USER_TRAFFIC_ALLOWED', 'true'],
    ['PAYMENT_QUERY_INLINE_WORKER', 'true'],
    ['REFUND_COMMAND_INLINE_WORKER', 'true'],
  ]) assert.equal(inspectDesignerOrderOfflineConfiguration({ ...environment(), [key]: value }).status, 'blocked', key);
});
