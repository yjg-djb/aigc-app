import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { request } from 'node:https';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

// Runs only in a disposable network=none container. PKI is synthetic and delivered via stdin.
const chunks = []; for await (const part of process.stdin) chunks.push(part);
const raw = Buffer.concat(chunks), pair = JSON.parse(raw.toString()); raw.fill(0);
for (const part of chunks) part.fill(0);
const forwarded = [];
const servers = [8787, 8080, 8000].map(port => createServer((req, res) => {
  forwarded.push({ port, path: req.url, scope: req.headers['x-ido-identity-scope'], host: req.headers.host, proto: req.headers['x-forwarded-proto'] });
  res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ synthetic: true, port, path: req.url }));
}));
let edge;
let stage = 'start-backends';
const call = (path, method = 'GET', extra = {}) => new Promise((resolve, reject) => {
  const req = request({ hostname: '127.0.0.1', port: 8443, servername: 'staging.fcztcx.com', path, method,
    ca: pair.authorityPem, rejectUnauthorized: true, headers: { host: 'staging.fcztcx.com', ...extra }, agent: false }, res => {
    const parts = []; res.on('data', part => parts.push(part)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts).toString() }));
  }); req.once('error', reject); req.setTimeout(8000, () => req.destroy(Error('TLS_PROBE_TIMEOUT'))); req.end();
});
try {
  for (const [index, server] of servers.entries()) { server.listen([8787, 8080, 8000][index], '127.0.0.1'); await once(server, 'listening'); }
  edge = spawn(process.execPath, ['/candidate-edge.mjs'], { stdio: ['pipe', 'pipe', 'pipe'] });
  stage = 'start-edge';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('EDGE_START_TIMEOUT')), 10000);
    edge.once('exit', () => { clearTimeout(timer); reject(Error('EDGE_START_EXIT')); });
    edge.stdout.on('data', part => { if (part.toString().includes('CANDIDATE_EDGE_READY')) { clearTimeout(timer); resolve(); } });
    edge.stderr.resume(); edge.once('error', reject);
  });
  edge.stdin.end(JSON.stringify({ id: '34bcd68236c945dcaa6c181b1d505867', origin: 'https://staging.fcztcx.com', key: pair.keyPem, certificate: pair.certificatePem }));
  pair.keyPem = '';
  await ready;
  stage = 'web-pages-and-assets';
  for (const path of ['/manage', '/manage/store/orders', '/manage/platform/users?code=synthetic']) {
    const response = await call(path); assert.equal(response.status, 200); assert.match(response.body, /IDO 管理后台/u);
    const assets = [...response.body.matchAll(/(?:src|href)="(\/manage\/assets\/[^"]+)"/gu)].map(match => match[1]);
    assert.ok(assets.length >= 3);
    for (const asset of assets) assert.equal((await call(asset)).status, 200);
  }
  assert.equal((await call('/manage/assets/missing.js')).status, 404);
  assert.equal((await call('/manage/.env')).status, 404);
  assert.equal((await call('/manage/platform', 'GET', { host: 'wrong.invalid' })).status, 421);
  assert.equal((await call('/manage/platform', 'POST')).status, 405);
  stage = 'realm-proxy';
  for (const realm of ['ido-store', 'ido-platform', 'ido-candidate-34bcd68236c945dcaa6c181b1d505867']) {
    const path = `/mobile-candidate/auth/realms/${realm}/.well-known/openid-configuration`;
    const result = await call(path, 'GET', { 'x-forwarded-proto': 'http', 'x-ido-identity-scope': 'platform' });
    assert.equal(result.status, 200); assert.equal(JSON.parse(result.body).path, path);
  }
  assert.ok(forwarded.filter(item => item.port === 8080).every(item => item.host === 'staging.fcztcx.com' && item.proto === 'https' && item.scope === 'platform'));
  stage = 'admission-and-app-proxy';
  assert.equal((await call('/mobile-candidate/app-api/api/health/ready')).status, 200);
  assert.equal((await call('/mobile-candidate/app-api/api/admin/users', 'PATCH')).status, 503);
  assert.equal((await call('/mobile-candidate/app-api/api/ai/agent-tasks/creative', 'POST')).status, 503);
  assert.equal((await call('/mobile-candidate/auth/admin/realms')).status, 404);
  assert.equal((await call('/mobile-candidate/auth/realms/master/protocol/openid-connect/auth')).status, 404);
  assert.equal((await call('/mobile-candidate/app-api/api/agent-runtime/api/v1/health/ready')).status, 200);
  assert.equal((await call('/mobile-candidate/auth/realms/ido-store/%2e%2e/master/x')).status, 404);
  assert.equal(forwarded.filter(item => item.port === 8787).length, 1);
  console.log(JSON.stringify({ passed: true, actualBuiltEdge: true, actualBuiltWeb: true, tlsVerification: true, outboundNetwork: false,
    backend: 'synthetic-loopback', liveIdentityAcceptance: false, maintenanceWritesRejected: true, consumerRealmPreserved: true }));
} catch (error) {
  console.log(JSON.stringify({ passed: false, stage, code: error.code ?? (/^[A-Z_]+$/u.test(error.message) ? error.message : 'ACCEPTANCE_FAILED'),
    ...(typeof error.actual === 'number' ? { actualStatus: error.actual, expectedStatus: error.expected } : {}) }));
  process.exitCode = 1;
} finally {
  if (edge?.exitCode === null) { const stopped = once(edge, 'exit'); edge.kill('SIGTERM'); await stopped; }
  for (const server of servers) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
}
