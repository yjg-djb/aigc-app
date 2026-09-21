// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresDatabase } from '../../server/storage/postgres/database.ts';
import { applyPostgresMigrations } from '../../server/storage/postgres/migrations.ts';
import { postgresSchemaMigrations } from '../../server/storage/postgres/schema-migrations.ts';
import { createPostgresCommerceRepository } from '../../server/storage/postgres/commerce-repository.ts';
import { createAlipayServerRuntime } from '../../server/candidates/alipay-server-runtime.ts';
import { createAlipayCandidateFixture } from '../fixtures/alipay-candidate.ts';
import { createPostgresPaymentRepository } from '../../server/storage/postgres/payment-repository.ts';
import type { VerifiedPaymentFact } from '../../server/context/payment.ts';

const connection = process.env.MANAGEMENT_APP_TEST_DATABASE_URL;
if (connection && connection !== 'postgres://postgres:management-local-test@127.0.0.1:56441/postgres') throw Error('ISOLATED_ORDER_EXPIRY_DATABASE_REQUIRED');

describe.skipIf(!connection).sequential('30-minute unpaid order expiry with real PostgreSQL', () => {
  const name = `order_expiry_${randomUUID().replaceAll('-', '')}`;
  const user = randomUUID(), store = randomUUID(), product = randomUUID(), variant = randomUUID();
  let admin: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>;
  let repository: ReturnType<typeof createPostgresCommerceRepository>;
  beforeAll(async () => {
    admin = createPostgresDatabase({ connectionString: connection! });
    await admin.query(`create database ${name}`);
    const url = new URL(connection!); url.pathname = `/${name}`;
    db = createPostgresDatabase({ connectionString: url.href, maxConnections: 6 });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    repository = createPostgresCommerceRepository(db);
    await db.query("insert into profiles(id,display_name) values($1,'Synthetic expiry user')", [user]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2,'Expiry store',$1::text,'merchant','active')", [store, user]);
    await db.query("insert into products(id,store_id,sku,name,category,base_price,status) values($1::uuid,$2,$1::text,'Expiry product','test',10,'active')", [product, store]);
    await db.query("insert into product_variants(id,product_id,name,sku,price,stock) values($1::uuid,$2,'Expiry variant',$1::text,10,100)", [variant, product]);
  }, 30000);
  afterAll(async () => { await db?.close(); if (admin) { await admin.query(`drop database if exists ${name}`); await admin.close(); } });
  async function order(dueSeconds = -1, state = 'pending_payment', payment = 'unpaid') {
    const id = randomUUID(), fulfillment = randomUUID();
    await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,payment_due_at)
      values($1::uuid,$1::text,$2,$3,$4,10,10,$5,$6,now()+make_interval(secs=>$7))`, [id,user,state,payment,randomUUID(),'a'.repeat(64),dueSeconds]);
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Expiry store',$4,10)", [fulfillment,id,store,state]);
    await db.query(`insert into order_items(order_id,fulfillment_id,product_id,variant_id,store_id,product_name,unit_price,quantity,line_total,price_version)
      values($1,$2,$3,$4,$5,'Expiry product',10,1,10,$6)`, [id,fulfillment,product,variant,store,randomUUID()]);
    await db.query('update product_variants set stock=stock-1 where id=$1', [variant]);
    return id;
  }
  async function attempt(id: string, status = 'pending') {
    const payment = randomUUID();
    await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,status) values($1::uuid,$2,'alipay',$1::text,10,1000,$3)", [payment,id,status]);
    return payment;
  }
  const state = async (id: string) => (await db.query('select status,payment_status from orders where id=$1', [id])).rows[0];
  const stock = async () => Number((await db.query<{ stock:number }>('select stock from product_variants where id=$1', [variant])).rows[0]!.stock);

  it('keeps an unexpired order and cancels once at the deadline, releasing inventory once', async () => {
    const id = await order(60), before = await stock();
    expect(await repository.expirePendingOrders(100)).toBe(0);
    await db.query('update orders set payment_due_at=now() where id=$1', [id]);
    expect((await Promise.all([repository.expirePendingOrders(100), repository.expirePendingOrders(100)])).sort()).toEqual([0,1]);
    expect(await repository.expirePendingOrders(100)).toBe(0);
    expect(await state(id)).toEqual({ status:'cancelled', payment_status:'unpaid' });
    expect(await stock()).toBe(before + 1);
    expect((await db.query("select count(*)::int n from order_lifecycle_events where order_id=$1 and event_type='pending_payment_expired'", [id])).rows[0]).toEqual({ n:1 });
  });
  it('expires unresolved orders while preserving payment evidence and protecting paid or anomalous orders', async () => {
    const paid = await order(-1,'paid','paid'), pending = await order(), anomalous = await order();
    const payment = await attempt(pending); await attempt(anomalous,'failed');
    await db.query("update orders set payment_anomaly='amount_mismatch' where id=$1", [anomalous]);
    const before = await stock();
    const evidence = (await db.query('select * from payments where id=$1', [payment])).rows;
    expect(await repository.expirePendingOrders(100)).toBe(1);
    expect(await state(paid)).toEqual({ status:'paid', payment_status:'paid' });
    expect(await state(pending)).toEqual({ status:'cancelled', payment_status:'unpaid' });
    expect((await db.query('select * from payments where id=$1', [payment])).rows).toEqual(evidence);
    expect(await stock()).toBe(before + 1);
    expect(await repository.expirePendingOrders(100)).toBe(0);
    expect((await state(anomalous))!.status).toBe('pending_payment');
  });
  it('skips an in-flight payment settlement without deadlocking or releasing inventory', async () => {
    const id = await order(), payment = await attempt(id), before = await stock();
    let ready!: () => void, release!: () => void;
    const locked = new Promise<void>(resolve => { ready = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const settlement = db.run(async tx => { await tx.query('select id from payments where id=$1 for update', [payment]); ready(); await gate; });
    try {
      await locked;
      expect(await repository.expirePendingOrders(100)).toBe(0);
      expect(await stock()).toBe(before);
    } finally { release(); await settlement; }
    expect(await repository.expirePendingOrders(100)).toBe(1);
  });
  it('the actual Alipay runtime expires idle unpaid orders without APP requests', async () => {
    const id = await order(), fixture = createAlipayCandidateFixture();
    await attempt(id);
    const runtime = createAlipayServerRuntime({ database:db, merchant:fixture.options,
      workerId:'expiry-runtime', pollMs:100, maintenance:repository,
      alerts:{ deploymentScope:'synthetic-expiry',providerCode:'unconfigured' },
      authenticate:async () => { throw Error('No HTTP request expected'); },
      readJsonBody:async () => ({}), send:() => {} });
    try {
      runtime.startWorkers();
      await expect.poll(async () => (await state(id))!.status, { timeout:5000 }).toBe('cancelled');
      expect(fixture.calls).toEqual([]);
    } finally { await runtime.stop(); }
  });

  it('expires a dead-letter payment order once without resetting its query history', async () => {
    const id = await order(), payment = await attempt(id), before = await stock();
    await db.query("insert into payment_query_jobs(payment_id,order_id,status,attempt_count,max_attempts,last_error_code) values($1,$2,'dead_letter',8,8,'ALIPAY_ORDER_QUERY_UNCONFIRMED')", [payment,id]);
    const history = (await db.query('select * from payment_query_jobs where payment_id=$1', [payment])).rows;
    expect((await Promise.all([repository.expirePendingOrders(100),repository.expirePendingOrders(100)])).sort()).toEqual([0,1]);
    expect(await state(id)).toEqual({status:'cancelled',payment_status:'unpaid'});
    expect(await stock()).toBe(before + 1);
    expect((await db.query('select status from payments where id=$1', [payment])).rows[0]).toEqual({status:'pending'});
    expect((await db.query('select * from payment_query_jobs where payment_id=$1', [payment])).rows).toEqual(history);
  });

  it.each([false,true])('quarantines success received after expiry without reopening or restoring stock again: paidBeforeDeadline=%s', async paidBeforeDeadline => {
    const id = await order(), payment = await attempt(id), before = await stock();
    expect(await repository.expirePendingOrders(100)).toBe(1);
    const payments = createPostgresPaymentRepository(db);
    // Synthetic verified fact at the repository boundary, not evidence of a real channel call.
    const fact: VerifiedPaymentFact = { provider:'alipay',providerPaymentId:payment,providerEventId:randomUUID(),status:'succeeded',
      amountMinor:1000,currency:'CNY',occurredAt:new Date(Date.now()-(paidBeforeDeadline?60000:0)).toISOString(),
      payloadHash:'a'.repeat(64),verificationMethod:'provider_query',signatureVerified:true,failureCode:null,metadata:{synthetic:true} };
    expect(await payments.applyProviderFact(fact)).toMatchObject({outcome:'late_succeeded',applied:false,replayed:false});
    expect(await payments.applyProviderFact(fact)).toMatchObject({replayed:true});
    expect(await repository.expirePendingOrders(100)).toBe(0);
    expect((await db.query('select status,payment_status,payment_anomaly from orders where id=$1',[id])).rows[0]).toEqual({status:'cancelled',payment_status:'paid',payment_anomaly:'late_succeeded'});
    expect((await db.query('select status from order_fulfillments where order_id=$1',[id])).rows[0]).toEqual({status:'cancelled'});
    expect(await stock()).toBe(before + 1);
    expect((await db.query("select count(*)::int n from order_lifecycle_events where order_id=$1 and event_type='pending_payment_expired'",[id])).rows[0]).toEqual({n:1});
    expect((await db.query("select count(*)::int n from platform_operational_alert_events where order_id=$1 and outcome='late_succeeded'",[id])).rows[0]).toEqual({n:1});
  });
});
