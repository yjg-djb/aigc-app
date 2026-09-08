import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startCandidateV3, candidateV3Wait } from './mobile-candidate-v3-runtime.mjs';
import { candidateOidcClient } from './mobile-candidate-oidc.ts';
import { verifyCandidateV3Commerce } from './mobile-candidate-v3-commerce.mjs';

export async function verifyCandidateV3(input, extraChecks) {
  const runtime = await startCandidateV3(input);
  const evidence = { status: 'running', scope: 'local-five-service-candidate-v3', id: runtime.id, sourceCommit: runtime.image.sourceCommit,
    schema: runtime.image.schema, imageId: runtime.image.imageId, origin: runtime.edge.origin };
  if (runtime.initialization) evidence.initialization = runtime.initialization;
  evidence.tooling = runtime.tooling;
  let failure;
  try {
    const request = async (path, token) => {
      const response = await runtime.edge.fetch(runtime.edge.origin + '/mobile-candidate/app-api' + path,
        { headers: token ? { Authorization: `Bearer ${token}` } : {} });
      return { status: response.status, body: await response.json() };
    };
    await candidateV3Wait(async () => (await request('/api/health')).status === 200, 'A4_API_HEALTH_TIMEOUT', 30000);
    const health = await request('/api/health');
    // API response is the contract DTO, not a fabricated local health snapshot.
    const data = health.body.data ?? health.body;
    assert.equal(data.releaseSha, runtime.image.sourceCommit);
    assert.equal(data.expectedSchemaVersion, runtime.image.schema);
    assert.equal(data.paymentConfigured, false); assert.equal(data.refundConfigured, false);
    assert.equal(data.aiRealUserTrafficAllowed, false);
    evidence.health = data;
    evidence.imageProbe = await runtime.imageProbe();
    const ready = await request('/api/health/ready');
    assert.equal(ready.status, 200);
    const readiness = ready.body.data ?? ready.body;
    assert.equal(readiness.releaseSha, runtime.image.sourceCommit);
    assert.equal(readiness.expectedSchemaVersion, runtime.image.schema);
    evidence.readiness = readiness;
    const ledger = JSON.parse(await runtime.sql('app-db', 'select json_agg(t order by id) from (select id,checksum from app_schema_migrations) t;'));
    assert.equal(ledger.at(-1).id, runtime.image.schema);
    assert.deepEqual(ledger, input.expectedMigrations ?? await runtime.migrationManifest());
    evidence.ledger = ledger;
    const oidc = candidateOidcClient(runtime.issuer, runtime.edge.fetch);
    const a = await oidc.login('candidate-a', runtime.passwords.a), b = await oidc.login('candidate-b', runtime.passwords.b);
    assert.equal((await request('/api/account')).status, 401);
    const accountA = await request('/api/account', a.access_token), accountB = await request('/api/account', b.access_token);
    assert.equal(accountA.status, 200); assert.equal(accountB.status, 200);
    evidence.consumer = { actualPkceLogins: 2, anonymousAccountStatus: 401, authenticatedAccountStatus: [accountA.status, accountB.status] };
    evidence.commerce = await verifyCandidateV3Commerce(runtime, a.access_token, b.access_token);
    for (const path of ['/api/products', '/api/orders']) {
      const response = await request(path, a.access_token); assert.equal(response.status, 200);
      evidence[path] = { status: response.status };
    }
    for (const path of ['/', '/api/health', '/mobile-candidate/auth/admin/', '/mobile-candidate/auth/realms/master/']) {
      const response = await runtime.edge.fetch(runtime.edge.origin + path); await response.body?.cancel(); assert.equal(response.status, 404);
    }
    assert.equal((await oidc.passwordGrant('candidate-a', runtime.passwords.a)).status, 400);
    evidence.boundary = { backendHostPorts: 0, directPasswordGrantStatus: 400, privatePathsStatus: 404 };
    if (extraChecks) evidence.extension = await extraChecks(runtime);
    evidence.status = 'passed';
  } catch (error) {
    evidence.status = 'failed'; evidence.diagnostics = await runtime.diagnostics();
    evidence.failureCode = /^[A-Z0-9_]+$/.test(error.message) ? error.message : error.code ?? 'A4_ACCEPTANCE_FAILED'; failure = error;
  } finally {
    evidence.cleanup = await runtime.stop();
    if (!evidence.cleanup.exits.every(e => e.accepted)) { evidence.status = 'failed'; failure ??= Error('A4_EXIT_NOT_ACCEPTED'); }
    evidence.deploymentReady = false;
    evidence.reportPath = join(runtime.directory, 'acceptance.json');
    await writeFile(evidence.reportPath, JSON.stringify(evidence, null, 2));
  }
  if (failure) throw Error(`A4_ACCEPTANCE_FAILED: ${evidence.reportPath}`, { cause: failure });
  return evidence;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  assert.ok([8, 10].includes(args.length), 'Expected --image-report --python --vite --docker and optional --tools-commit pairs');
  const options = Object.fromEntries(Array.from({ length: args.length / 2 }, (_, i) => [args[i * 2], args[i * 2 + 1]]));
  const report = await verifyCandidateV3({ imageReport: options['--image-report'], toolsCommit: options['--tools-commit'], python: options['--python'], vitePath: options['--vite'], docker: options['--docker'],
    progress: event => console.log(JSON.stringify({ event })) });
  console.log(JSON.stringify({ status: report.status, reportPath: report.reportPath }));
}
