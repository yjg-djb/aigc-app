import { randomBytes } from 'node:crypto';
import type { Readable, Writable } from 'node:stream';
import type { PurchaseMaintenanceEvidence, PurchaseMaintenanceHost, PurchaseMaintenanceJournal } from './purchase-maintenance.ts';

/** Inherited pipes only: no listener, process launch or implicit evidence/lock ownership.
 * Supervisor must retain the Python owner's lease through child exit and reconciliation. */
// An inspection rechecks stopped writers and the restored backup; it is not
// the short credential prelude. Keep each reply bounded, with the supervisor's
// overall I/O deadline and original maintenance window enforced separately.
export function createPurchaseMaintenanceChannel(input: Readable, output: Writable, planSha256: string, timeoutMs = 120_000): PurchaseMaintenanceHost {
  if (!/^[a-f0-9]{64}$/u.test(planSha256) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120_000) {
    throw Error('PURCHASE_MAINTENANCE_CHANNEL_CONFIG');
  }
  const session = randomBytes(16).toString('hex');
  let sequence = 0, active = false, used = false, poisoned = false, buffer = Buffer.alloc(0);
  let pending: { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout } | undefined;
  const fail = () => {
    poisoned = true;
    if (pending) { clearTimeout(pending.timer); pending.reject(Error('PURCHASE_MAINTENANCE_CHANNEL_LOST')); pending = undefined; }
    input.destroy(); output.destroy();
  };
  input.on('error', fail); output.on('error', fail); input.on('end', fail); input.on('close', fail);
  input.on('data', (chunk: Buffer | string) => {
    if (poisoned) return;
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    if (buffer.length > 8192) { fail(); return; }
    const newline = buffer.indexOf(10);
    if (newline < 0) return;
    if (newline !== buffer.length - 1 || !pending) { fail(); return; }
    try {
      const reply: unknown = JSON.parse(buffer.toString('utf8'));
      if (typeof reply !== 'object' || reply === null || Array.isArray(reply)) throw Error();
      const value = reply as Record<string, unknown>;
      if (Object.keys(value).sort().join(',') !== 'ok,planSha256,result,sequence,session' || value.ok !== true
        || value.session !== session || value.sequence !== sequence || value.planSha256 !== planSha256) throw Error();
      const current = pending; pending = undefined; clearTimeout(current.timer); buffer = Buffer.alloc(0);
      current.resolve(value.result);
    } catch { fail(); }
  });
  const request = (operation: string, args: unknown = null): Promise<unknown> => {
    if (poisoned || pending) { fail(); return Promise.reject(Error('PURCHASE_MAINTENANCE_CHANNEL_UNAVAILABLE')); }
    const raw = JSON.stringify({ session, sequence: ++sequence, planSha256, operation, args }) + '\n';
    if (Buffer.byteLength(raw) > 8192) { fail(); return Promise.reject(Error('PURCHASE_MAINTENANCE_CHANNEL_LIMIT')); }
    return new Promise((resolve, reject) => {
      pending = { resolve, reject, timer: setTimeout(fail, timeoutMs) };
      try { output.write(raw, error => { if (error) fail(); }); } catch { fail(); }
    });
  };
  const ack = async (operation: string, args: unknown = null) => {
    if (await request(operation, args) !== true) { fail(); throw Error('PURCHASE_MAINTENANCE_CHANNEL_ACK'); }
  };
  const requireActive = () => { if (!active || poisoned) throw Error('PURCHASE_MAINTENANCE_CHANNEL_INACTIVE'); };
  input.resume(); // The private bootstrap reader hands over a paused stream.
  return {
    async withExclusiveLease<T>(work: () => Promise<T>): Promise<T> {
      if (used) throw Error('PURCHASE_MAINTENANCE_CHANNEL_USED');
      used = true;
      try {
        await ack('begin'); active = true;
        const result = await work();
        await ack('end');
        return result;
      } finally { active = false; fail(); }
    },
    async inspect() {
      requireActive();
      const value = await request('inspect');
      if (typeof value !== 'object' || value === null || Array.isArray(value)) { fail(); throw Error('PURCHASE_MAINTENANCE_EVIDENCE_INVALID'); }
      const v = value as Record<string, unknown>;
      const booleans = ['leaseHeld', 'windowValid', 'admissionClosed', 'allWritersStopped', 'backupAfterStop', 'backupRestoreVerified', 'previousWorkerReaped'];
      if (v.planSha256 !== planSha256 || !['databaseIdentity', 'backupSha256', 'configurationSha256', 'restoreReceiptSha256'].every(key => typeof v[key] === 'string' && /^[a-f0-9]{64}$/u.test(v[key]))
        || !booleans.every(key => typeof v[key] === 'boolean') || Object.keys(v).length !== 12) {
        fail(); throw Error('PURCHASE_MAINTENANCE_EVIDENCE_INVALID');
      }
      return v as unknown as PurchaseMaintenanceEvidence;
    },
    async readJournal() {
      requireActive();
      const value = await request('read');
      if (value === null) return null;
      if (typeof value !== 'object' || Array.isArray(value)) { fail(); throw Error('PURCHASE_MAINTENANCE_JOURNAL_INVALID'); }
      const v = value as Record<string, unknown>;
      if (Object.keys(v).length !== 2 || v.planSha256 !== planSha256 || !['purchase-intent', 'purchase-complete'].includes(String(v.stage))) {
        fail(); throw Error('PURCHASE_MAINTENANCE_JOURNAL_INVALID');
      }
      return v as unknown as PurchaseMaintenanceJournal;
    },
    async compareAndSetJournal(before, after) { requireActive(); await ack('cas', { before, after }); },
  };
}
