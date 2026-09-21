import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:https';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
assert.equal(process.env.DESIGNER_EDGE_PROBE, 'isolated-internal-network');
const tls = JSON.parse(await readFile('/probe-config/tls.json', 'utf8'));
const child = spawn(process.execPath, ['ops/agent-experience/edge.ts'], { stdio: ['pipe', 'inherit', 'inherit'] });
const exit = new Promise(resolve => child.once('exit', resolve));
child.stdin.end(JSON.stringify({ id: '34bcd68236c945dcaa6c181b1d505867', origin: 'https://staging.fcztcx.com', key: tls.keyPem, certificate: tls.certificatePem }));
function call(path, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: 8443, servername: 'staging.fcztcx.com', ca: tls.authorityPem, method,
      path, headers: { host: 'staging.fcztcx.com' }, timeout: 4000 }, res => { res.resume(); res.on('end', () => resolve(res.statusCode)); });
    req.on('error', reject); req.on('timeout', () => req.destroy(Error('EDGE_TIMEOUT'))); req.end();
  });
}
try {
  let ready = false;
  for (let i = 0; i < 90; i++) { try { ready = await call('/mobile-candidate/app-api/api/health/ready') === 200; } catch { /* listener startup */ } if (ready) break; await delay(1000); }
  assert.equal(ready, true);
  assert.equal(await call('/mobile-candidate/app-api/api/account'), 401);
  assert.equal(await call('/api/health/ready'), 404);
  console.log('DESIGNER_EDGE_OPEN_VERIFIED');
  let closed = false;
  for (let i = 0; i < 90; i++) { if (await call('/mobile-candidate/app-api/api/account') === 503) { closed = true; break; } await delay(1000); }
  assert.equal(closed, true); assert.equal(await call('/mobile-candidate/app-api/api/health/ready'), 200);
  assert.equal(await call('/mobile-candidate/app-api/api/orders', 'POST'), 503);
  console.log(JSON.stringify({ status: 'designer-edge-passed', tlsVerified: true, health: 200, anonymousAccount: 401,
    closedAccount: 503, closedWrite: 503, nonPrefixedRoute: 404, realPayment: false, releaseReady: false }));
} finally { child.kill('SIGTERM'); await exit; }
