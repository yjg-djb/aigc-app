// Linux-only, network=none test namespace. Synthetic keys stay in the signer child.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { generateKeyPairSync, randomUUID, verify, constants, createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { startAlipaySigningServer } from '../server/candidates/alipay-signing-server.ts';
import { localAlipaySigning } from '../server/integrations/alipay-signing.ts';

const socket = '/run/designer-synthetic.sock';
const merchant = { appId: '2021000000000001', sellerId: '2088000000000001', keyMode: 'public_key', notifyUrl: 'https://synthetic.invalid/notify' };
assert.equal(process.platform, 'linux');
assert.equal(process.env.DESIGNER_SIGNER_ISOLATED_PROBE, 'synthetic-network-none');
if (process.argv[2] === 'signer') {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const provider = localAlipaySigning(key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
  let server;
  process.on('message', async command => {
    try {
      if (command === 'start') server = await startAlipaySigningServer(socket, { appId: merchant.appId, sellerId: merchant.sellerId, notifyUrl: merchant.notifyUrl, maxAmountMinor: 200000, allowRefunds: false }, provider);
      else if (command === 'stop') { await server?.stop(); server = undefined; }
      else throw Error('UNEXPECTED_COMMAND');
      process.send({ command, publicKey: provider.publicKeyPem });
    } catch { process.send({ failed: true }); }
  });
  process.on('disconnect', () => { void server?.stop().finally(() => process.exit()); if (!server) process.exit(); });
} else {
  await probe();
}

async function probe() {
  const postMaintenance = process.env.DESIGNER_EXISTING_SCHEMA_PROBE === 'post-maintenance-0138';
  assert.ok(process.env.DESIGNER_EXISTING_SCHEMA_PROBE === undefined || postMaintenance);
  assert.equal(process.env.DATABASE_URL, postMaintenance
    ? `postgresql://synthetic:${'d'.repeat(64)}@127.0.0.1:5432/app_test`
    : 'postgresql://agent_app_test:synthetic_only@127.0.0.1:5432/agent_app');
  const { createPostgresDatabase } = await import('../server/storage/postgres/database.ts');
  const { applyPostgresMigrations } = await import('../server/storage/postgres/migrations.ts');
  const { tryOnAppRuntimeMigrations } = await import('../server/candidates/agent-app-migrations.ts');
  const { designerOrderIntentsMigrations } = await import('../server/candidates/designer-order-intents-migrations.ts');
  const { agentAppResourceFixture } = await import('../tests/fixtures/agent-app-resources.ts');
  const { agentAppHostEnvironment } = await import('../tests/fixtures/agent-app-host.ts');
  const { designerOrderApiCompanionEnvironment } = await import('../tests/fixtures/designer-order-api-companion.ts');
  const { startAgentAppHost } = await import('../server/candidates/agent-app-host.ts');
  const { startAgentAppExperience } = await import('../server/candidates/agent-app-experience-entry.mjs');
  const { createAlipaySigningClient } = await import('../server/integrations/alipay-signing-client.ts');
  const { createAlipayAppOrderPreparer } = await import('../server/integrations/alipay-app-order.ts');
  const { createJwtIdentityProvider } = await import('../server/engines/identity-provider.ts');
  const { createTryOnPersonMediaService } = await import('../server/orchestration/try-on-person-media-service.ts');
  const { createPostgresTryOnPersonMediaRepository } = await import('../server/storage/postgres/try-on-person-media-repository.ts');
  const db = createPostgresDatabase({ connectionString: process.env.DATABASE_URL });
  const child = fork(fileURLToPath(import.meta.url), ['signer'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { DESIGNER_SIGNER_ISOLATED_PROBE: 'synthetic-network-none' } });
  const exited = new Promise(resolve => child.once('exit', resolve));
  const command = name => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.off('message', receive); reject(Error('SIGNER_COMMAND_TIMEOUT')); }, 5000);
    function receive(value) { clearTimeout(timer); if (value.command !== name || value.failed) reject(Error('SIGNER_COMMAND_FAILED')); else resolve(value.publicKey); }
    child.once('message', receive); child.send(name);
  });
  let experience, host, fixture;
  const nativeFetch = globalThis.fetch;
  try {
    if (postMaintenance) {
      const { readPostgresSchemaGate } = await import('../server/storage/postgres/runtime-schema-gate.ts');
      assert.equal((await readPostgresSchemaGate(db, designerOrderIntentsMigrations, '0138_designer_order_intents')).compatible, true);
    } else {
      assert.equal((await db.query('select count(*)::int n from information_schema.tables where table_schema=\'public\'')).rows[0].n, 0);
      await applyPostgresMigrations(db, tryOnAppRuntimeMigrations);
      await db.query(await readFile('/app/ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql', 'utf8'));
      await applyPostgresMigrations(db, designerOrderIntentsMigrations);
    }
    const publicKey = await command('start');
    await writeFile('/tmp/app.pem', publicKey);
    await writeFile('/tmp/platform.pem', generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }));
    await writeFile('/tmp/alipay.json', JSON.stringify({ ...merchant, signerSocketPath: socket, alipayPublicKeyPath: '/tmp/platform.pem', registeredAppPublicKeyPath: '/tmp/app.pem' }));
    const signer = createAlipaySigningClient(socket, publicKey);
    await signer.check();
    const request = { provider: 'alipay', localPaymentId: randomUUID(), orderId: randomUUID(), idempotencyKey: randomUUID(), orderNo: 'SYNTHETIC', amountMinor: 1234, currency: 'CNY', expiresAt: new Date(Date.now() + 600000).toISOString() };
    async function signAndVerify() {
      const prepared = await createAlipayAppOrderPreparer({ ...merchant, signingProvider: signer }).prepareIntent(request, 'Synthetic');
      const fields = new URLSearchParams(prepared.orderString), signature = fields.get('sign'); fields.delete('sign');
      const canonical = [...fields].sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => `${key}=${value}`).join('&');
      assert.equal(verify('RSA-SHA256', Buffer.from(canonical), { key: publicKey, padding: constants.RSA_PKCS1_PADDING }, Buffer.from(signature, 'base64')), true);
    }
    await signAndVerify();
    fixture = agentAppResourceFixture(process.env.DATABASE_URL);
    const policy = { provider: 'synthetic', model: 'synthetic', credits: 1, priceVersion: 'synthetic-v1', dispatchTtlSeconds: 300, undeliveredPolicy: 'hold_for_review_v1' };
    const policies = { creative: { ...policy, scopeHash: 'a'.repeat(64) }, display: { ...policy, scopeHash: 'b'.repeat(64) } };
    const environment = { ...agentAppHostEnvironment(policies), ...designerOrderApiCompanionEnvironment(fixture.environment),
      CANDIDATE_DESIGNER_ORDER_WORKER_ENABLED: 'local-acceptance-only', AGENT_APP_WORKER_STALE_MS: '120000',
      CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'alipay-loopback-acceptance', ALIPAY_SERVER_CONFIG_PATH: '/tmp/alipay.json' };
    if (process.env.DESIGNER_EDGE_PROBE === 'isolated-internal-network') {
      const bytes = await readFile('/probe-config/contract.json');
      Object.assign(environment, { API_HOST: '0.0.0.0', API_PORT: '8787',
        CANDIDATE_DESIGNER_DEPLOYMENT_PROFILE: 'staging-edge-0138', CANDIDATE_DESIGNER_ORDER_PAYMENT_PROFILE: 'alipay-edge-acceptance',
        DESIGNER_DEPLOYMENT_CONTRACT_PATH: '/probe-config/contract.json', DESIGNER_DEPLOYMENT_CONTRACT_SHA256: createHash('sha256').update(bytes).digest('hex') });
    }
    Object.assign(process.env, environment);
    globalThis.fetch = (url, init) => String(url).startsWith('http://127.0.0.1:') ? nativeFetch(url, init) : fixture.transports.identity(url, init);
    const unavailable = async () => { throw Error('SYNTHETIC_UPSTREAM_EXECUTION_FORBIDDEN'); };
    const emptyQueue = async () => assert.equal((await db.query('select count(*)::int n from ai_agent_app_tasks')).rows[0].n, 0);
    const identity = createJwtIdentityProvider({ issuer: environment.OIDC_ISSUER_URL, audience: environment.OIDC_AUDIENCE, jwksUrl: environment.OIDC_JWKS_URL, fetch: fixture.transports.identity });
    const resources = { database: db, storage: fixture.object.storage, preflight: emptyQueue, close: async () => {},
      creative: { submissionScope: policies.creative.scopeHash, preflightSubmission: emptyQueue, submit: unavailable, findSubmission: unavailable },
      display: { submissionScope: policies.display.scopeHash, preflightSubmission: emptyQueue, submit: unavailable, findSubmission: unavailable },
      creativeArtifacts: { scopeHash: policies.creative.scopeHash }, displayArtifacts: {}, review: { review: unavailable },
      issuer: { issue: unavailable }, models: { resolve: unavailable }, authenticate: req => identity.authenticate(req.headers.authorization),
      designer: { engine: { guideConfigured: true, guideProvider: 'synthetic', guideModel: 'synthetic', guide: unavailable },
        allowance: { id: randomUUID(), maximumCalls: 10, dailyUserLimit: 10, expiresAt: new Date(Date.now() + 3600000).toISOString() }, generationEnabled: true },
      tryOn: { sources: {}, media: {}, personal: createTryOnPersonMediaService(createPostgresTryOnPersonMediaRepository(db), fixture.object.storage,
        { scopeHash: 'a'.repeat(64), policyVersion: 'synthetic-v1', reviewPersonal: unavailable },
        { retentionMs: 3600000, uploadTtlMs: 60000, consentVersion: 'synthetic-v1' }), sourceGrants: {} } };
    const start = failStartup => startAgentAppExperience({ startHost: async ({ environment: captured }) => {
      host = await startAgentAppHost({ environment: captured, openResources: async () => resources }); return host;
    }, loadRuntime: async () => {
      if (failStartup) throw Error('SYNTHETIC_API_STARTUP_FAILURE');
      const runtime = await import('../server/bootstrap.mjs');
      return { startServer: options => runtime.startServer({ ...options, designerOrderTransports: { identity: fixture.transports.identity, storage: fixture.object.handler } }) };
    } });
    if (postMaintenance) {
      await assert.rejects(start(true), /SYNTHETIC_API_STARTUP_FAILURE/u);
      assert.equal(host.snapshot().status, 'stopped');
      await assert.rejects(nativeFetch(`http://127.0.0.1:${host.address.port}/health`, { signal: AbortSignal.timeout(2000) }),
        error => error.cause?.code === 'ECONNREFUSED');
    }
    experience = await start(false);
    const base = `http://127.0.0.1:${experience.address.port}`;
    async function waitReady(status) {
      const until = Date.now() + 12000;
      while (Date.now() < until) { const response = await fetch(base + '/api/health/ready'); await response.arrayBuffer(); if (response.status === status) return; await delay(200); }
      throw Error(`READINESS_${status}_NOT_OBSERVED`);
    }
    await waitReady(200);
    await command('stop'); await assert.rejects(signer.check()); await assert.rejects(signAndVerify());
    await waitReady(503);
    const blocked = await fetch(base + `/api/orders/${request.orderId}/payment-intents`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(blocked.status, 503); await blocked.arrayBuffer();
    assert.equal(await command('start'), publicKey); await signer.check(); await signAndVerify(); await waitReady(200);
    if (process.env.DESIGNER_EDGE_PROBE === 'isolated-internal-network') {
      console.log('DESIGNER_EDGE_PROBE_READY');
      let done = false;
      for (let index = 0; index < 300; index++) {
        try { done = await readFile('/tmp/edge-probe-complete', 'utf8') === 'complete'; } catch (error) { if (error.code !== 'ENOENT') throw error; }
        if (done) break; await delay(1000);
      }
      assert.equal(done, true, 'EDGE_PROBE_COMPLETION_REQUIRED');
    }
    await experience.shutdown(); assert.equal(host.snapshot().status, 'stopped');
    console.log(JSON.stringify({ status: 'designer-signer-linux-passed', readySequence: [200, 503, 200], rsa2Verified: true,
      outagePaymentStatus: 503, signerSeparateProcess: true, syntheticKeys: true, channelRequests: 0,
      postMaintenance, startupFailureCleaned: postMaintenance, realPayment: false, releaseReady: false }));
  } finally {
    await experience?.shutdown(); await host?.shutdown(); fixture?.close(); globalThis.fetch = nativeFetch;
    if (child.connected) child.disconnect();
    await Promise.race([exited, delay(3000)]); if (child.exitCode === null) { child.kill('SIGKILL'); await exited; }
    await db.close();
  }
}
