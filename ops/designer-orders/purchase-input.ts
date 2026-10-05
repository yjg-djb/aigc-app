import type { Readable } from 'node:stream';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { purchaseMaintenancePlanSha, type PurchaseMaintenancePlan } from './purchase-maintenance.ts';
import { readDesignerMaintenanceDatabaseIdentity } from './maintenance-readback.ts';

/** A single bounded private prelude precedes the request/reply protocol on inherited stdin.
 * The supervisor waits for a request before sending any other bytes. Never log raw failures. */
export function readPurchaseMaintenancePassword(input: Readable, planSha256: string, timeoutMs = 10_000): Promise<Buffer> {
  if (!/^[a-f0-9]{64}$/u.test(planSha256) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    return Promise.reject(Error('PURCHASE_PRIVATE_INPUT_REFUSED'));
  }
  const header = Buffer.from(`ido-purchase-private-input-v1 ${planSha256}\n`, 'ascii');
  const expected = header.length + 65;
  return new Promise((resolve, reject) => {
    const buffer = Buffer.alloc(expected);
    let size = 0, settled = false;
    const cleanup = () => {
      clearTimeout(timer); input.pause();
      input.off('data', data); input.off('end', fail); input.off('close', fail); input.off('error', fail);
      buffer.fill(0);
    };
    const fail = () => {
      if (settled) return;
      settled = true; cleanup(); input.destroy(); reject(Error('PURCHASE_PRIVATE_INPUT_REFUSED'));
    };
    const data = (chunk: Buffer | string) => {
      if (settled) return;
      if (!Buffer.isBuffer(chunk) || size + chunk.length > expected) { fail(); return; }
      chunk.copy(buffer, size); size += chunk.length;
      if (size !== expected) return;
      if (!buffer.subarray(0, header.length).equals(header) || buffer[expected - 1] !== 10
        || !buffer.subarray(header.length, expected - 1).every(value => value >= 48 && value <= 57 || value >= 97 && value <= 102)) {
        fail(); return;
      }
      const password = Buffer.from(buffer.subarray(header.length, expected - 1));
      settled = true; cleanup(); resolve(password);
    };
    const timer = setTimeout(fail, timeoutMs);
    input.on('end', fail); input.on('close', fail); input.on('error', fail); input.on('data', data);
    input.resume();
  });
}

export interface MaintenanceDatabaseTarget { user: string; database: string; }

/** Target is public, source-verified configuration, never inferred from credentials or environment. */
export async function openPurchaseMaintenanceDatabase(input: Readable, plan: PurchaseMaintenancePlan, target: MaintenanceDatabaseTarget) {
  const sha = purchaseMaintenancePlanSha(plan);
  if (!target || Object.keys(target).sort().join(',') !== 'database,user'
    || typeof target.user !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/u.test(target.user)
    || typeof target.database !== 'string' || !/^[a-z][a-z0-9_]{0,62}$/u.test(target.database)) {
    throw Error('PURCHASE_PRIVATE_INPUT_REFUSED');
  }
  const password = await readPurchaseMaintenancePassword(input, sha);
  let database;
  try {
    database = createPostgresDatabase({
      connectionString: `postgresql://${target.user}:${password.toString('ascii')}@127.0.0.1:5432/${target.database}`,
      maxConnections: 1, connectionTimeoutMs: 5000, applicationName: 'ido-purchase-maintenance',
    });
    if (await readDesignerMaintenanceDatabaseIdentity(database) !== plan.databaseIdentity) throw Error();
    return database;
  } catch {
    if (database) try { await database.close(); } catch { /* Return only the owned redacted error. */ }
    throw Error('PURCHASE_PRIVATE_DATABASE_REFUSED');
  } finally { password.fill(0); }
}
