import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { createPostgresDatabase } from '../server/storage/postgres/database.ts';
import { initializePostgresSchemaGate, readPostgresSchemaGate } from '../server/storage/postgres/runtime-schema-gate.ts';
import { managementAppRuntimeMigrations } from '../server/candidates/agent-app-migrations.ts';
import { createPostgresCommerceRepository } from '../server/storage/postgres/commerce-repository.ts';
import { createPostgresPaymentRepository } from '../server/storage/postgres/payment-repository.ts';
import { createAlipayServerRuntime } from '../server/candidates/alipay-server-runtime.ts';
import { createAlipayCandidateFixture } from '../tests/fixtures/alipay-candidate.ts';

assert.equal(process.env.IDO_LOCAL_SYNTHETIC, 'yes');
assert.equal(process.env.APP_SCHEMA_VERSION, '0123_management_account_domains');
const connectionString = process.env.IDO_LOCAL_BACKUP_FIXTURE === 'yes'
  ? 'postgres://postgres:synthetic-only@127.0.0.1:5432/fixture'
  : 'postgres://postgres:synthetic-only@postgres:5432/postgres';
const db = createPostgresDatabase({ connectionString, maxConnections: 6 });
let runtime;
try {
  // Separate agent-owned schema required by 0120+, as on the existing host.
  await db.query(await readFile('/app/scripts/fixture-task-store.sql', 'utf8'));
  await initializePostgresSchemaGate(db, managementAppRuntimeMigrations, '0123_management_account_domains');
  assert.equal((await readPostgresSchemaGate(db, managementAppRuntimeMigrations, '0123_management_account_domains')).compatible, true);
  const user = randomUUID(), store = randomUUID(), product = randomUUID(), variant = randomUUID();
  await db.query("insert into profiles(id,display_name) values($1,'Synthetic image acceptance')", [user]);
  await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2,'Fixture store',$1::text,'merchant','active')", [store, user]);
  await db.query("insert into products(id,store_id,sku,name,category,base_price,status) values($1::uuid,$2,$1::text,'Fixture product','test',10,'active')", [product, store]);
  await db.query("insert into product_variants(id,product_id,name,sku,price,stock) values($1::uuid,$2,'Fixture variant',$1::text,10,100)", [variant, product]);
  const commerce = createPostgresCommerceRepository(db);
  async function order(seconds, paid = false) {
    const id = randomUUID(), fulfillment = randomUUID(), state = paid ? 'paid' : 'pending_payment';
    await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,payment_due_at)
      values($1::uuid,$1::text,$2,$3,$4,10,10,$5,$6,now()+make_interval(secs=>$7))`,
    [id, user, state, paid ? 'paid' : 'unpaid', randomUUID(), 'a'.repeat(64), seconds]);
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Fixture store',$4,10)", [fulfillment, id, store, state]);
    await db.query(`insert into order_items(order_id,fulfillment_id,product_id,variant_id,store_id,product_name,unit_price,quantity,line_total,price_version)
      values($1,$2,$3,$4,$5,'Fixture product',10,1,10,$6)`, [id, fulfillment, product, variant, store, randomUUID()]);
    await db.query('update product_variants set stock=stock-1 where id=$1', [variant]);
    return id;
  }
  const pending = await order(-1), unexpired = await order(1800), paid = await order(-1, true), payment = randomUUID();
  await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) values($1::uuid,$2,'alipay',$1::text,10,1000,'pending')", [payment, pending]);
  await db.query("insert into payment_query_jobs(payment_id,order_id,status,attempt_count,max_attempts,last_error_code) values($1,$2,'dead_letter',8,8,'ALIPAY_ORDER_QUERY_UNCONFIRMED')", [payment, pending]);
  const history = (await db.query('select * from payment_query_jobs where payment_id=$1', [payment])).rows;
  const fixture = createAlipayCandidateFixture();
  runtime = createAlipayServerRuntime({ database: db, merchant: fixture.options, workerId: 'image-expiry', pollMs: 100,
    maintenance: commerce, alerts: { deploymentScope: 'synthetic-image', providerCode: 'unconfigured' },
    authenticate: async () => { throw Error('NO_HTTP_EXPECTED'); }, readJsonBody: async () => ({}), send: () => {} });
  runtime.startWorkers();
  for (let i = 0; i < 100; i++) {
    if ((await db.query('select status from orders where id=$1', [pending])).rows[0].status === 'cancelled') break;
    await delay(100);
  }
  await runtime.stop(); runtime = undefined;
  assert.equal((await db.query('select status from orders where id=$1', [pending])).rows[0].status, 'cancelled');
  assert.equal((await db.query('select status from orders where id=$1', [unexpired])).rows[0].status, 'pending_payment');
  assert.equal((await db.query('select status from orders where id=$1', [paid])).rows[0].status, 'paid');
  assert.deepEqual((await db.query('select * from payment_query_jobs where payment_id=$1', [payment])).rows, history);
  assert.deepEqual(fixture.calls, []);
  assert.equal(await commerce.expirePendingOrders(100), 0);
  assert.equal((await db.query('select stock from product_variants where id=$1', [variant])).rows[0].stock, 98);
  const fact = { provider: 'alipay', providerPaymentId: payment, providerEventId: randomUUID(), status: 'succeeded',
    amountMinor: 1000, currency: 'CNY', occurredAt: new Date().toISOString(), payloadHash: 'a'.repeat(64),
    verificationMethod: 'provider_query', signatureVerified: true, failureCode: null, metadata: { synthetic: true } };
  const payments = createPostgresPaymentRepository(db);
  assert.equal((await payments.applyProviderFact(fact)).outcome, 'late_succeeded');
  assert.equal((await payments.applyProviderFact(fact)).replayed, true);
  assert.deepEqual((await db.query('select status,payment_status,payment_anomaly from orders where id=$1', [pending])).rows[0],
    { status: 'cancelled', payment_status: 'paid', payment_anomaly: 'late_succeeded' });
  assert.equal((await db.query('select stock from product_variants where id=$1', [variant])).rows[0].stock, 98);
  assert.equal((await db.query('select status from order_fulfillments where order_id=$1', [pending])).rows[0].status, 'cancelled');
  assert.equal((await db.query("select count(*)::int n from order_lifecycle_events where order_id=$1 and event_type='pending_payment_expired'", [pending])).rows[0].n, 1);
  console.log(JSON.stringify({ status: 'image-0123-expiry-accepted', schemaMigrations: managementAppRuntimeMigrations.length,
    automaticCancellation: true, paidAndUnexpiredProtected: true, inventoryReleasedOnce: true,
    queryHistoryPreserved: true, latePaymentQuarantined: true, realProviderCalls: 0 }));
} finally { await runtime?.stop(); await db.close(); }
