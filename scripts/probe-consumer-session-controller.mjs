// Private pipe RPC to the local synthetic Docker owner. Never a live entrypoint.
import { createInterface } from 'node:readline';
import { randomBytes } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import { runConsumerSessionMaintenance } from '../ops/mobile-candidate/consumer-session-controller.mjs';
import { createConsumerSessionTransport } from '../ops/mobile-candidate/consumer-session-transport.mjs';
import { ConsumerSessionMaintenanceFailed } from '../ops/mobile-candidate/consumer-session-maintenance-flow.mjs';

const lines = createInterface({ input: process.stdin });
let sequence = 0, pending;
lines.on('line', line => {
  try {
    const response = JSON.parse(line);
    if (!pending || response.id !== pending.id) throw Error('RPC_SEQUENCE');
    const { resolve, reject } = pending; pending = undefined;
    if (response.ok) resolve(response.value); else reject(Error('LOCAL_HOST_REFUSED'));
  } catch { pending?.reject(Error('RPC_INVALID')); pending = undefined; }
});
function rpc(method, args = []) {
  if (pending) throw Error('RPC_CONCURRENT');
  return new Promise((resolve, reject) => {
    pending = { id: ++sequence, resolve, reject };
    process.stdout.write(JSON.stringify({ id: sequence, method, args }) + '\n');
  });
}
const methods = ['assertMaintenanceAuthorization', 'assertLeaseAndBinding', 'inspectEntry', 'verifyReady',
  'verifyIdle', 'verifyRestartPrerequisites', 'journalIntent', 'closeAdmission', 'openAdmission',
  'stopCurrentRuntime', 'verifyAllStopped', 'startIdentityDatabase', 'backupAndVerifyRestore',
  'assertOwnedAdministrator', 'verifyAdministratorAbsent', 'verifyOriginalIdentityPreserved',
  'stopOfflineResources', 'verifyNoOfflineWriters', 'restoreCurrentRuntimeClosed', 'closeOwnedAdmissionOnFailure'];
try {
  if (process.env.IDO_LOCAL_SYNTHETIC !== 'yes') throw Error('LOCAL_ONLY');
  const runId = process.env.IDO_FIXTURE_RUN;
  if (!/^[a-f0-9]{24}$/u.test(runId)) throw Error('RUN_INVALID');
  const host = Object.fromEntries(methods.map(name => [name, (...args) => rpc(name, args)]));
  host.startTemporaryAdmin = name => rpc('startTemporaryAdmin', [name]);
  const binding = await rpc('binding');
  const secret = Buffer.from(process.env.IDO_FIXTURE_SECRET, 'hex'), key = randomBytes(32);
  delete process.env.IDO_FIXTURE_SECRET;
  const loseResponse = process.env.IDO_FIXTURE_LOST_PUT_RESPONSE === 'yes';
  const transport = createConsumerSessionTransport(async (url, options) => {
    if (options.method === 'PUT') await rpc('recordPutAttempt');
    const response = await fetch(url.replace('http://127.0.0.1:8080/', `http://ido-session-${runId}-kc:8080/`), options);
    if (loseResponse && options.method === 'PUT' && response.status === 204) {
      await response.body?.cancel();
      await rpc('recordLostPutResponse');
      throw Error('SYNTHETIC_RESPONSE_LOSS_AFTER_REAL_WRITE');
    }
    return response;
  });
  try {
    const report = await runConsumerSessionMaintenance({ host, binding, runId, secret, key, transport,
      store: {
        async writeNew(bytes) {
          const file = await open('/tmp/session-baseline.enc', 'wx', 0o600);
          try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
        },
        read: () => readFile('/tmp/session-baseline.enc'),
      } });
    await rpc('complete', [report]);
  } catch (error) {
    if (!loseResponse || !(error instanceof ConsumerSessionMaintenanceFailed)) throw error;
    await rpc('expectedFailure', [error.report]);
  } finally { secret.fill(0); key.fill(0); }
} catch {
  process.exitCode = 1;
} finally { lines.close(); process.stdin.destroy(); }
