// Private offline operator. The bound Python owner holds the deployment lease,
// stops all normal writers, owns the temporary admin, and verifies database preservation.
import { open, readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { createConsumerSessionAdmin } from './consumer-session-admin.mjs';
import { createConsumerSessionTransport } from './consumer-session-transport.mjs';
import { createConsumerSessionPolicyClient } from './consumer-session-policy-client.mjs';
import { prepareConsumerSessionPolicy, verifyConsumerSessionPolicyChange } from './consumer-session-policy-guard.mjs';
import { encryptSessionBaseline, decryptSessionBaseline } from './consumer-session-baseline.mjs';

const ensure = value => { if (value !== true) throw Error('SESSION_PRIVATE_COMMAND_REFUSED'); };
async function writeNew(name, bytes) {
  const file = await open('/session-policy/'+name, 'wx', 0o600);
  try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
}
export async function runSessionCommand(input, io = { writeNew, read: name => readFile('/session-policy/'+name), transport: createConsumerSessionTransport() }) {
  ensure(input && ['apply', 'cleanup'].includes(input.mode) && /^[a-f0-9]{24}$/u.test(input.runId)
    && /^[a-f0-9]{64}$/u.test(input.secret) && /^[a-f0-9]{64}$/u.test(input.key));
  const secret = Buffer.from(input.secret, 'hex'), key = Buffer.from(input.key, 'hex');
  const context = { ...input.binding, runId: input.runId };
  const guard = async () => Number.isFinite(input.deadline) && Date.now() < input.deadline;
  const report = { policyState: 'not_attempted', adminRevoked: false, handoffRequired: true };
  const admin = createConsumerSessionAdmin({ runId: input.runId, secret, transport: io.transport,
    assertMaintenance: guard, assertOwnedAdministrator: async name => name === 'session-maintenance-'+input.runId,
    // Host independently verifies absence in the database before restoring service.
    verifyAdministratorAbsent: async name => {
      const receipt = await io.adminAbsent?.(name);
      return receipt === true;
    } });
  let before;
  try {
    ensure(await guard()); await admin.authenticate();
    const client = createConsumerSessionPolicyClient({ request: admin.request, assertMaintenance: guard });
    if (input.mode === 'apply') {
      before = await client.readPolicySnapshot();
      const plan = prepareConsumerSessionPolicy(before);
      await io.writeNew('baseline.enc', encryptSessionBaseline(before, key, context));
      ensure(decryptSessionBaseline(await io.read('baseline.enc'), key, context).snapshotSha256 === plan.snapshotSha256);
      await io.writeNew('put-intent.json', Buffer.from(JSON.stringify({ snapshotSha256: plan.snapshotSha256, request: plan.request })));
      report.policyState = 'unknown';
      try { await client.applyPolicy(plan.request); }
      catch { /* Observe an uncertain PUT once below. Never replay it. */ }
    } else {
      try { before = decryptSessionBaseline(await io.read('baseline.enc'), key, context).snapshot; }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    const current = await client.readPolicySnapshot();
    if (before) {
      try { verifyConsumerSessionPolicyChange(before, current); report.policyState = 'applied'; }
      catch {
        ensure(prepareConsumerSessionPolicy(before).snapshotSha256 === prepareConsumerSessionPolicy(current).snapshotSha256);
        report.policyState = 'unchanged';
      }
    } else { prepareConsumerSessionPolicy(current); report.policyState = 'unchanged'; }
  } catch { report.policyState = 'unknown'; }
  finally {
    try { const revoked = await admin.revoke(); report.adminRevoked = revoked.adminRevoked && !revoked.handoffRequired; }
    catch { report.adminRevoked = false; }
    secret.fill(0); key.fill(0);
  }
  report.handoffRequired = !report.adminRevoked || !['applied', 'unchanged'].includes(report.policyState);
  return Object.freeze(report);
}

if (process.argv[1] === '/candidate/ops/mobile-candidate/consumer-session-live-command.mjs') {
  const lines = createInterface({ input: process.stdin });
  const iterator = lines[Symbol.asyncIterator]();
  try {
    const first = await iterator.next(); ensure(!first.done && first.value.length < 4096);
    const input = JSON.parse(first.value);
    const report = await runSessionCommand(input, { writeNew, read: name => readFile('/session-policy/'+name),
      transport: createConsumerSessionTransport(), adminAbsent: async name => {
        process.stdout.write(JSON.stringify({ method: 'adminAbsent', name })+'\n');
        const next = await iterator.next(); ensure(!next.done && next.value.length < 128);
        return JSON.parse(next.value).absent === true;
      } });
    process.stdout.write(JSON.stringify({ method: 'complete', report })+'\n');
    process.exitCode = report.handoffRequired ? 1 : 0;
  } catch { process.exitCode = 1; }
  finally { lines.close(); process.stdin.destroy(); }
}
