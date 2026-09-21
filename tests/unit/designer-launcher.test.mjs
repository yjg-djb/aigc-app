import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveLauncher } from '../../ops/designer-orders/prepare-launcher.mjs';
import { ossPrivateStorageIdentity } from '../../server/context/ai-private-storage-identity.ts';

const parent = readFileSync(new URL('../../ops/designer-orders/startup-0123.mjs', import.meta.url));
const binding = readFileSync(new URL('../../ops/designer-orders/bind-resources.mjs', import.meta.url));
const files = deriveLauncher(parent, binding);
// Only resolve the companion import to the actual repository module for local tests.
const executable = files['api-start.mjs'].replace('"./designer-bind-resources.mjs"',
  JSON.stringify(new URL('../../ops/designer-orders/bind-resources.mjs', import.meta.url).href));
const launcher = await import('data:text/javascript;base64,' + Buffer.from(executable).toString('base64'));
const original = await import('../../ops/designer-orders/startup-0123.mjs');
const overlay = JSON.parse(readFileSync(new URL('../../ops/designer-orders/runtime-overlay.json', import.meta.url), 'utf8'));
function environment() {
  return { ...overlay.fixedEnvironment, CANDIDATE_DATABASE_NAME: 'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867',
    OIDC_ISSUER_URL: 'https://identity.synthetic.invalid/consumer', OIDC_AUDIENCE: 'consumer',
    OIDC_JWKS_URL: 'https://identity.synthetic.invalid/consumer/keys', AGENT_APP_STORAGE_PROVIDER: 'aliyun-oss',
    AGENT_APP_OSS_REGION: 'cn-shenzhen', AGENT_APP_OSS_BUCKET: 'synthetic-orders', AGENT_APP_OSS_EXPECTED_OWNER: '1234567890123456',
    AGENT_APP_OSS_INTERNAL: 'true', AGENT_APP_OSS_TIMEOUT_MS: '5000',
    AGENT_APP_STORAGE_IDENTITY: ossPrivateStorageIdentity({ region: 'cn-shenzhen', bucket: 'synthetic-orders', expectedBucketOwner: '1234567890123456' }) };
}
function frame() {
  const values = { accessKeyId: 'LTAIsyntheticKey', arkApiKey: 'syntheticArkApiKey', databasePassword: 'a'.repeat(64),
    executionId: '34bcd68236c945dcaa6c181b1d505867', format: 'ido-ai-designer-startup-v1', role: 'api',
    secretAccessKey: 'syntheticSecretKey', serviceToken: 'b'.repeat(64) };
  return Buffer.from(JSON.stringify(values) + '\n');
}
test('derivation is deterministic and refuses a changed parent', () => {
  assert.deepEqual(deriveLauncher(parent, binding), files);
  assert.throws(() => deriveLauncher(Buffer.concat([parent, Buffer.from(' ')]), binding));
});
test('0138 startup binds injected resources while preserving the original review binding', () => {
  const env = environment(), value = launcher.parseApiFrame(frame());
  launcher.applyApiFrame(value, env);
  assert.equal(env.DESIGNER_ORDERS_DATABASE_URL, env.DATABASE_URL);
  assert.equal(env.DESIGNER_ORDERS_OSS_SECRET_ACCESS_KEY, env.AGENT_APP_OSS_SECRET_ACCESS_KEY);
  assert.equal(env.AGENT_APP_REVIEW_ACCEPTANCE_ID, original.serverReviewBinding(value.accessKeyId).acceptanceId);
});
test('wrong schema, identity conflict or preexisting secret refuses before input mutation', () => {
  for (const fields of [{ APP_SCHEMA_VERSION: '0123_management_account_domains' },
    { DESIGNER_ORDERS_STORAGE_IDENTITY: 'oss-v1:' + '0'.repeat(64) }, { DATABASE_URL: 'do-not-overwrite' }]) {
    const env = { ...environment(), ...fields }, before = { ...env };
    assert.throws(() => launcher.applyApiFrame(launcher.parseApiFrame(frame()), env)); assert.deepEqual(env, before);
  }
});
test('original frame validation remains strict and original launcher still rejects 0138', () => {
  for (const raw of [Buffer.from('{}'), Buffer.concat([frame(), Buffer.from(' ')]),
    Buffer.from(frame().toString().replace('"role":"api"', '"role":"agent"'))]) assert.throws(() => launcher.parseApiFrame(raw));
  assert.throws(() => original.applyApiFrame(original.parseApiFrame(frame()), environment()));
});
