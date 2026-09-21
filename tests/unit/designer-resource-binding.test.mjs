import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bindDesignerOrderResources } from '../../ops/designer-orders/bind-resources.mjs';
import { ossPrivateStorageIdentity } from '../../server/context/ai-private-storage-identity.ts';

const overlay = JSON.parse(readFileSync(new URL('../../ops/designer-orders/runtime-overlay.json', import.meta.url), 'utf8'));
function environment() {
  return { ...overlay.fixedEnvironment,
    DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:1/orders',
    OIDC_ISSUER_URL: 'https://identity.synthetic.invalid/consumer', OIDC_AUDIENCE: 'consumer',
    OIDC_JWKS_URL: 'https://identity.synthetic.invalid/consumer/keys',
    AGENT_APP_STORAGE_PROVIDER: 'aliyun-oss',
    AGENT_APP_STORAGE_IDENTITY: ossPrivateStorageIdentity({ region: 'cn-shenzhen', bucket: 'synthetic-orders', expectedBucketOwner: '1234567890123456' }),
    AGENT_APP_OSS_REGION: 'cn-shenzhen', AGENT_APP_OSS_BUCKET: 'synthetic-orders',
    AGENT_APP_OSS_EXPECTED_OWNER: '1234567890123456', AGENT_APP_OSS_INTERNAL: 'true', AGENT_APP_OSS_TIMEOUT_MS: '5000',
    AGENT_APP_OSS_ACCESS_KEY_ID: 'syntheticAccessKey', AGENT_APP_OSS_SECRET_ACCESS_KEY: 'syntheticSecretAccessKey',
  };
}
test('binds the same injected database, consumer and storage without mutating inputs', () => {
  const source = environment(), before = { ...source }, result = bindDesignerOrderResources(source);
  assert.deepEqual(source, before); assert.ok(Object.isFrozen(result));
  assert.equal(result.DESIGNER_ORDERS_DATABASE_URL, source.DATABASE_URL);
  assert.equal(result.DESIGNER_ORDERS_OIDC_ISSUER_URL, source.OIDC_ISSUER_URL);
  assert.equal(result.DESIGNER_ORDERS_OSS_SECRET_ACCESS_KEY, source.AGENT_APP_OSS_SECRET_ACCESS_KEY);
  assert.equal(result.DESIGNER_ORDERS_STORAGE_IDENTITY, source.AGENT_APP_STORAGE_IDENTITY);
});
test('rejects conflicting destination credentials, token or database without changing source', () => {
  for (const key of ['DESIGNER_ORDERS_DATABASE_URL', 'DESIGNER_ORDERS_OSS_SECRET_ACCESS_KEY', 'DESIGNER_ORDERS_OSS_SESSION_TOKEN']) {
    const source = { ...environment(), [key]: 'do-not-log-this-value' }, before = { ...source };
    assert.throws(() => bindDesignerOrderResources(source), { message: 'DESIGNER_RESOURCE_BINDING_REFUSED' });
    assert.deepEqual(source, before);
  }
});
test('requires explicit 0138 selection, complete injection and matching storage identity', () => {
  for (const change of [{ APP_SCHEMA_VERSION: '0123_management_account_domains' },
    { CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: 'disabled' }, { DATABASE_URL: undefined },
    { AGENT_APP_OSS_SECRET_ACCESS_KEY: undefined }, { AGENT_APP_STORAGE_IDENTITY: 'oss-v1:' + '0'.repeat(64) },
    { DESIGNER_ORDERS_IDENTITY_DOMAIN: 'store' }]) {
    assert.throws(() => bindDesignerOrderResources({ ...environment(), ...change }), { message: 'DESIGNER_RESOURCE_BINDING_REFUSED' });
  }
});
test('preserves optional session token and refuses mixed-provider configuration', () => {
  const source = { ...environment(), AGENT_APP_OSS_SESSION_TOKEN: 'syntheticToken' };
  assert.equal(bindDesignerOrderResources(source).DESIGNER_ORDERS_OSS_SESSION_TOKEN, 'syntheticToken');
  assert.throws(() => bindDesignerOrderResources({ ...source, DESIGNER_ORDERS_S3_BUCKET: 'other' }));
});
