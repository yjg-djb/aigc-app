import { readFileSync, mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { validateAgentAppApiEnvironment } from '../../server/candidates/agent-app-api-configuration.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectDesignerStartup } from '../../ops/designer-orders/check-startup.mjs';
import { bindDesignerOrderResources } from '../../ops/designer-orders/bind-resources.mjs';
import { ossPrivateStorageIdentity } from '../../server/context/ai-private-storage-identity.ts';
const overlay = JSON.parse(readFileSync(new URL('../../ops/designer-orders/runtime-overlay.json', import.meta.url)));
function environment() {
  const policy = { scopeHash: 'a'.repeat(64), provider: 'synthetic', model: 'synthetic', credits: 1,
    priceVersion: 'synthetic-v1', dispatchTtlSeconds: 300, undeliveredPolicy: 'hold_for_review_v1' };
  return bindDesignerOrderResources({ ...overlay.fixedEnvironment,
    CANDIDATE_AGENT_APP_ENABLED: 'local-acceptance-only', CANDIDATE_AGENT_APP_API_ENABLED: 'local-acceptance-only',
    CANDIDATE_DESIGNER_ORDER_API_ENABLED: 'local-acceptance-only', CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED: 'local-acceptance-only',
    CANDIDATE_PRIVATE_OPERATIONS_SCOPE: 'a'.repeat(64), API_HOST: '127.0.0.1', API_PORT: '0',
    APP_ORIGIN: 'https://synthetic.invalid', API_SHUTDOWN_TIMEOUT_MS: '1000',
    AGENT_APP_WORKER_ID: 'synthetic-startup', AGENT_APP_POLL_INTERVAL_MS: '1000', AGENT_APP_WORKER_STALE_MS: '120000',
    AGENT_APP_POLICIES: JSON.stringify({ creative: policy, display: { ...policy, scopeHash: 'b'.repeat(64) } }),
    DATABASE_URL: 'postgres://synthetic:synthetic@127.0.0.1:1/db', OIDC_ISSUER_URL: 'https://identity.synthetic.invalid',
    OIDC_AUDIENCE: 'consumer', OIDC_JWKS_URL: 'https://identity.synthetic.invalid/keys',
    AGENT_APP_STORAGE_PROVIDER: 'aliyun-oss', AGENT_APP_OSS_REGION: 'cn-shenzhen', AGENT_APP_OSS_BUCKET: 'synthetic-orders',
    AGENT_APP_OSS_EXPECTED_OWNER: '1234567890123456', AGENT_APP_OSS_INTERNAL: 'true', AGENT_APP_OSS_TIMEOUT_MS: '30000',
    AGENT_APP_OSS_ACCESS_KEY_ID: 'syntheticAccessKey', AGENT_APP_OSS_SECRET_ACCESS_KEY: 'syntheticSecretKey',
    AGENT_APP_STORAGE_IDENTITY: ossPrivateStorageIdentity({ region: 'cn-shenzhen', bucket: 'synthetic-orders', expectedBucketOwner: '1234567890123456' }) });
}
test('complete loopback-only test configuration passes both real startup gates without release admission', () => {
  assert.deepEqual(inspectDesignerStartup(environment()), { status: 'configuration_passed', api: true, worker: true,
    issues: [], serviceStarted: false, networkRequests: 0, releaseReady: false });
});
test('deployment listener and payment configuration are independently rejected', () => {
  for (const patch of [{ API_HOST: '0.0.0.0' }, { ALIPAY_SERVER_CONFIG_PATH: '/synthetic/merchant.json' }]) {
    const report = inspectDesignerStartup({ ...environment(), ...patch });
    assert.equal(report.status, 'blocked'); assert.equal(report.api, false);
    assert.ok(!JSON.stringify(report).includes('/synthetic/merchant.json'));
  }
});
test('each opt-in is required and no input is mutated', () => {
  for (const key of ['CANDIDATE_DESIGNER_ORDER_API_ENABLED', 'CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED']) {
    const source = { ...environment() }; delete source[key]; const before = { ...source };
    assert.equal(inspectDesignerStartup(source).status, 'blocked'); assert.deepEqual(source, before);
  }
});

test('explicit Alipay coexistence remains loopback-only, complete and immutable', () => {
  const input = { ...environment(), CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'alipay-loopback-acceptance', ALIPAY_SERVER_CONFIG_PATH: fileURLToPath(import.meta.url) };
  assert.equal(inspectDesignerStartup(input).status, 'configuration_passed');
  for (const patch of [{ API_HOST: '0.0.0.0' }, { STRIPE_SECRET_KEY: '' }, { STRIPE_WEBHOOK_SECRET: '' },
    { ALIPAY_SERVER_CONFIG_PATH: undefined }, { ALIPAY_SERVER_CONFIG_PATH: 'relative.json' },
    { CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'true' }, { CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED: undefined },
    { CANDIDATE_AGENT_APP_ENABLED: undefined }, { CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: undefined }]) {
    assert.equal(inspectDesignerStartup({ ...input, ...patch }).status, 'blocked');
  }
  assert.throws(() => validateAgentAppApiEnvironment(input, undefined, { ...input, CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: undefined }));
});

test('edge profile requires pinned immutable source-bound contract and rejects drift', () => {
  const directory = mkdtempSync(join(tmpdir(), 'designer-contract-')), path = join(directory, 'contract.json');
  const sourceCommit = 'a'.repeat(40), submissionScope = 'a'.repeat(64);
  const raw = JSON.stringify({ format: 'ido-designer-edge-contract-v1', sourceCommit, submissionScope, schema: '0138_designer_order_intents',
    api: { host: '0.0.0.0', port: 8787, publishedPorts: [] }, edge: { host: '127.0.0.1', port: 18443, admission: 'required' } });
  writeFileSync(path, raw); chmodSync(path, 0o444);
  try {
    const input = { ...environment(), API_HOST: '0.0.0.0', API_PORT: '8787', APP_RELEASE_SHA: sourceCommit,
      CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE: 'staging-edge-0138', CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'alipay-edge-acceptance',
      ALIPAY_SERVER_CONFIG_PATH: fileURLToPath(import.meta.url), DESIGNER_DEPLOYMENT_CONTRACT_PATH: path,
      DESIGNER_DEPLOYMENT_CONTRACT_SHA256: createHash('sha256').update(raw).digest('hex') };
    assert.equal(inspectDesignerStartup(input).status, 'configuration_passed');
    for (const patch of [{ DESIGNER_DEPLOYMENT_CONTRACT_SHA256: '0'.repeat(64) }, { APP_RELEASE_SHA: 'b'.repeat(40) },
      { CANDIDATE_PRIVATE_OPERATIONS_SCOPE: 'b'.repeat(64) }, { API_PORT: '8788' }, { API_HOST: '127.0.0.1' },
      { CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE: undefined }, { DESIGNER_DEPLOYMENT_CONTRACT_PATH: undefined },
      { CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'alipay-loopback-acceptance' }]) {
      assert.equal(inspectDesignerStartup({ ...input, ...patch }).status, 'blocked');
    }
    assert.throws(() => validateAgentAppApiEnvironment(input, undefined, { ...input, DESIGNER_DEPLOYMENT_CONTRACT_SHA256: 'b'.repeat(64) }));
    chmodSync(path, 0o644); assert.equal(inspectDesignerStartup(input).status, 'blocked');
    writeFileSync(path, raw + '\n'); chmodSync(path, 0o444); assert.equal(inspectDesignerStartup(input).status, 'blocked');
  } finally { chmodSync(path, 0o644); rmSync(directory, { recursive: true }); }
});

test('production 0149 binds the API and private companion to one production contract', () => {
  const directory = mkdtempSync(join(tmpdir(), 'production-0149-'));
  const path = join(directory, 'contract.json'), origin = 'https://api.fcztcx.com';
  const release = 'b'.repeat(40), schema = '0149_ai_experience_admission';
  const bytes = JSON.stringify({ format: 'ido-production-edge-contract-v1', origin, sourceCommit: release,
    submissionScope: 'a'.repeat(64), schema, api: { host: '0.0.0.0', port: 8787, publishedPorts: [] },
    edge: { host: '127.0.0.1', port: 18444, admission: 'required' } });
  writeFileSync(path, bytes); chmodSync(path, 0o444);
  try {
    const issuer = origin + '/auth/realms/ido-production', jwks = issuer + '/protocol/openid-connect/certs';
    const db = 'postgresql://ido_consumer_web:fixture@ido-production-business-pg16/ido_production';
    const env = { ...environment(), APP_ENV: 'production', NODE_ENV: 'production', APP_RUNTIME_MODE: 'production',
      APP_ORIGIN: origin, AGENT_APP_MEDIA_ORIGIN: origin, AGENT_APP_MEDIA_PATH_PREFIX: '/app-api',
      OIDC_ISSUER_URL: issuer, DESIGNER_ORDERS_OIDC_ISSUER_URL: issuer, OIDC_JWKS_URL: jwks, DESIGNER_ORDERS_OIDC_JWKS_URL: jwks,
      DATABASE_URL: db, DESIGNER_ORDERS_DATABASE_URL: db, WEB_CONSUMER_IDENTITY_SYNC: 'restricted-v1',
      AGENT_APP_PROCESS_MODE: 'external', API_HOST: '0.0.0.0', API_PORT: '8787', APP_RELEASE_SHA: release, APP_SCHEMA_VERSION: schema,
      CANDIDATE_DESIGNER_ORDER_HOST_PROFILE: 'display-products-0149', CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE: 'production-edge-0149',
      DESIGNER_DEPLOYMENT_CONTRACT_PATH: path, DESIGNER_DEPLOYMENT_CONTRACT_SHA256: createHash('sha256').update(bytes).digest('hex'),
      DISPLAY_PRODUCTS_ENABLED: 'true', VEHICLE_DISPLAY_ENABLED: 'true', CREATIVE_MATERIALS_ENABLED: 'true',
      CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'alipay-edge-acceptance', PAYMENT_RUNTIME_MODE: 'external',
      PAYMENT_RUNTIME_DB_ROLE: 'ido_alipay_accounting', PAYMENT_RUNTIME_DATABASE: 'ido_production',
      PAYMENT_RUNTIME_TOKEN_FILE: join(directory, 'token'), PAYMENT_RUNTIME_SOCKET: '/run/ido-production/accounting.sock' };
    assert.equal(inspectDesignerStartup(env).status, 'configuration_passed');
    for (const patch of [{APP_RUNTIME_MODE:'staging'}, {CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE:'staging-edge-0149'},
      {APP_ORIGIN:'https://staging.fcztcx.com'}, {OIDC_ISSUER_URL:issuer+'-other'}, {AGENT_APP_MEDIA_PATH_PREFIX:''},
      {DATABASE_URL:db.replace('ido_consumer_web','postgres')}, {AGENT_APP_PROCESS_MODE:'legacy'},
      {PAYMENT_RUNTIME_MODE:'legacy'}, {WEB_CONSUMER_IDENTITY_SYNC:'ordinary'}, {API_HOST:'0.0.0.0',API_PORT:'0'},
      {DESIGNER_DEPLOYMENT_CONTRACT_SHA256:'0'.repeat(64)}]) {
      assert.equal(inspectDesignerStartup({...env,...patch}).status,'blocked',Object.keys(patch).join(','));
    }
  } finally { chmodSync(path,0o644); rmSync(directory,{recursive:true}); }
});

test('0149 edge keeps the payment profile with a dedicated accounting channel and no Web signer', () => {
  const directory=mkdtempSync(join(tmpdir(),'designer-0149-accounting-')),contract=join(directory,'contract.json');
  const release='a'.repeat(40),scope='a'.repeat(64),schema='0149_ai_experience_admission';
  const bytes=JSON.stringify({format:'ido-designer-edge-contract-v1',sourceCommit:release,submissionScope:scope,schema,
    api:{host:'0.0.0.0',port:8787,publishedPorts:[]},edge:{host:'127.0.0.1',port:18443,admission:'required'}});
  writeFileSync(contract,bytes,{mode:0o444});chmodSync(contract,0o444);
  const input={...environment(),API_HOST:'0.0.0.0',API_PORT:'8787',APP_RELEASE_SHA:release,APP_SCHEMA_VERSION:schema,
    CANDIDATE_DESIGNER_ORDER_HOST_PROFILE:'display-products-0149',CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE:'staging-edge-0149',
    DISPLAY_PRODUCTS_ENABLED:'true',VEHICLE_DISPLAY_ENABLED:'true',CREATIVE_MATERIALS_ENABLED:'true',
    CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE:'alipay-edge-acceptance',DESIGNER_DEPLOYMENT_CONTRACT_PATH:contract,
    DESIGNER_DEPLOYMENT_CONTRACT_SHA256:createHash('sha256').update(bytes).digest('hex'),
    PAYMENT_RUNTIME_MODE:'external',PAYMENT_RUNTIME_DB_ROLE:'stage_accounting',PAYMENT_RUNTIME_DATABASE:'fixture_app',
    PAYMENT_RUNTIME_TOKEN_FILE:join(directory,'token'),PAYMENT_RUNTIME_SOCKET:'/run/ido-fixture/accounting.sock'};
  try {
    assert.equal(inspectDesignerStartup(input).status,'configuration_passed');
    assert.doesNotThrow(()=>validateAgentAppApiEnvironment(input,undefined,{...input}));
    for(const patch of [{ALIPAY_SERVER_CONFIG_PATH:'/signing/merchant.json'},{PAYMENT_RUNTIME_DATABASE_URL_FILE:'/private/accounting.db'},
      {PAYMENT_RUNTIME_MODE:'legacy'},{PAYMENT_RUNTIME_MODE:'accounting'},{PAYMENT_RUNTIME_SOCKET:'/run/../elsewhere.sock'},
      {PAYMENT_RUNTIME_TOKEN_FILE:'relative-token'},{PAYMENT_RUNTIME_DB_ROLE:undefined},{CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE:undefined},
      {DESIGNER_DEPLOYMENT_CONTRACT_SHA256:'0'.repeat(64)}])assert.equal(inspectDesignerStartup({...input,...patch}).status,'blocked');
    for(const patch of [{PAYMENT_RUNTIME_DB_ROLE:'another_login'},{PAYMENT_RUNTIME_SOCKET:'/run/alternate.sock'},
      {PAYMENT_RUNTIME_TOKEN_FILE:join(directory,'other')}])assert.throws(()=>validateAgentAppApiEnvironment(input,undefined,{...input,...patch}));
  } finally {chmodSync(contract,0o644);rmSync(directory,{recursive:true});}
});
