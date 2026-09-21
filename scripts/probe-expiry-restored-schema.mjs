import assert from 'node:assert/strict';
import { createPostgresDatabase } from '../server/storage/postgres/database.ts';
import { readPostgresSchemaGate } from '../server/storage/postgres/runtime-schema-gate.ts';
import { managementAppRuntimeMigrations } from '../server/candidates/agent-app-migrations.ts';

assert.equal(process.env.IDO_LOCAL_SYNTHETIC, 'yes');
assert.equal(process.env.IDO_LOCAL_BACKUP_FIXTURE, 'yes');
assert.equal(process.env.APP_SCHEMA_VERSION, '0123_management_account_domains');
const db = createPostgresDatabase({ connectionString: 'postgres://postgres:synthetic-only@127.0.0.1:5432/fixture' });
try {
  assert.equal((await readPostgresSchemaGate(db, managementAppRuntimeMigrations, '0123_management_account_domains')).compatible, true);
  assert.equal(managementAppRuntimeMigrations.length, 123);
  const required = ['orders', 'payments', 'payment_query_jobs', 'order_lifecycle_events', 'agent_runtime_tasks'];
  for (const name of required) {
    assert.equal((await db.query('select to_regclass($1)::text as name', [`public.${name}`])).rows[0].name, name);
  }
  assert.deepEqual((await db.query('select status,count(*)::int as n from orders group by status order by status')).rows,
    [{ status: 'cancelled', n: 1 }, { status: 'paid', n: 1 }, { status: 'pending_payment', n: 1 }]);
  assert.equal((await db.query('select stock from product_variants')).rows[0].stock, 98);
  assert.equal((await db.query("select count(*)::int as n from orders where status='cancelled' and payment_status='paid' and payment_anomaly='late_succeeded'")).rows[0].n, 1);
  assert.equal((await db.query("select count(*)::int as n from order_lifecycle_events where event_type='pending_payment_expired'")).rows[0].n, 1);
  console.log(JSON.stringify({ status: 'restored-0123-expiry-verified', migrations: 123, agentStoragePresent: true,
    ordersAndLatePaymentPreserved: true, inventoryPreserved: true }));
} finally {
  await db.close();
}
