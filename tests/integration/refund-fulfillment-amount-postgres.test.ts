// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, type AfterSaleActionInput } from "../../server/context/after-sales.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createAlipayRefundBusinessFixture } from "../fixtures/alipay-refund-business-contracts.ts";
import { createWechatpayRefundBusinessFixture } from "../fixtures/wechatpay-refund-business-contracts.ts";
import { assertRefundFulfillmentAmount } from "../../server/storage/postgres/refund-fulfillment-amount.ts";
import { bindRefundInventoryAuthority, insertRefundInventoryAuthorityItems } from "../../server/storage/postgres/refund-inventory-effects.ts";
import type { QueryExecutor } from "../../server/core/database.ts";

const url = process.env.AFTER_SALES_TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;
const databaseName = `refund_fulfillment_test_${randomUUID().replaceAll("-", "")}`;
let root: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, created = false;
let sales: ReturnType<typeof createPostgresAfterSalesRepository>, payments: ReturnType<typeof createPostgresPaymentRepository>;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-refund-cap",
  email: null, displayName: "Synthetic", avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [] });
const buyer = principal("consumer"), merchant = principal("merchant"), admin = principal("admin"), otherMerchant = principal("merchant");
const storeId = randomUUID(), otherStoreId = randomUUID();
const action = (name: string, amount: number | null = null): AfterSaleActionInput => ({ action: name, approvedAmount: amount, note: "Synthetic reviewed evidence", evidence: {}, logistics: {}, idempotencyKey: randomUUID() });
const context = () => ({ database: db, repository: payments, userId: buyer.accountId, storeId });

async function order(subtotal = 50) {
  const orderId = randomUUID(), fulfillmentId = randomUUID(), otherId = randomUUID();
  await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
    values($1,$2,$3,'pending_payment','unpaid',100,100,'CNY',$4,repeat('a',64),now()+interval '30 minutes')`, [orderId, `OD-${orderId}`, buyer.accountId, randomUUID()]);
  for (const [id, store, amount] of [[fulfillmentId, storeId, subtotal], [otherId, otherStoreId, 100 - subtotal]]) await db.query(`insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal)
    values($1,$2,$3,'Synthetic store','pending_payment',$4)`, [id, orderId, store, amount]);
  await db.query(`insert into order_items(order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version)
    values($1,$2,$3,'Synthetic other store item',$5,1,$5,$4)`, [orderId, otherId, otherStoreId, randomUUID(), 100 - subtotal]);
  return { orderId, fulfillmentId };
}

async function approved(fulfillmentId: string, amount: number, legacyAmount = false) {
  const input = { fulfillmentId, requestType: "refund_only" as const, reasonCode: "synthetic", reason: "Synthetic refund reason", evidence: {}, idempotencyKey: randomUUID() };
  const id = (await sales.create(buyer.accountId, input, afterSaleFingerprint(input))).item.id;
  // Existing applications created before remaining-amount validation still require authorization-time protection.
  if (legacyAmount) await db.query("update after_sale_requests set requested_amount=$2 where id=$1", [id, amount]);
  const accept = action("accept"), approve = action("approve", amount);
  const prevLimit = process.env.MERCHANT_AUTO_REFUND_MAX_YUAN;
  process.env.MERCHANT_AUTO_REFUND_MAX_YUAN = "0";
  try {
    await sales.transition(merchant.accountId, "merchant", id, accept, afterSaleFingerprint(accept));
  } finally {
    if (prevLimit === undefined) delete process.env.MERCHANT_AUTO_REFUND_MAX_YUAN;
    else process.env.MERCHANT_AUTO_REFUND_MAX_YUAN = prevLimit;
  }
  await sales.transition(admin.accountId, "platform", id, approve, afterSaleFingerprint(approve));
  return id;
}

async function stripePrepare(id: string, input = action("prepare_refund")) {
  await sales.prepareRefund(admin.accountId, id, input, afterSaleFingerprint(input));
  const row = (await db.query<{ id: string }>("select id from payment_refunds where after_sale_id=$1", [id])).rows[0]!;
  return { refundId: row.id, input };
}
async function stripeResult(refundId: string, amount: number, status: "succeeded" | "failed" = "succeeded") {
  return sales.applyProviderResult({ provider: "stripe", localRefundId: refundId, providerRefundId: `synthetic-${refundId}`, providerEventId: randomUUID(), status,
    failureCode: status === "failed" ? "synthetic_failure" : null, failureMessage: null, amount, currency: "CNY", occurredAt: new Date().toISOString(),
    payloadHash: "a".repeat(64), verificationMethod: "provider_api", signatureVerified: false });
}

async function setup(provider: "stripe" | "alipay" | "wechatpay", firstAmount = 40, subtotal = 50) {
  if (provider === "stripe") {
    const target = await order(subtotal), paymentId = randomUUID();
    await db.query("update orders set status='paid',payment_status='paid' where id=$1", [target.orderId]);
    await db.query("update order_fulfillments set status='paid' where order_id=$1", [target.orderId]);
    await db.query("insert into order_items(order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1,$2,$3,'Synthetic item',$5,1,$5,$4)", [target.orderId, target.fulfillmentId, storeId, randomUUID(), subtotal]);
    await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,100,10000,'CNY','succeeded')", [paymentId, target.orderId, `synthetic-${paymentId}`]);
    const saleId = await approved(target.fulfillmentId, firstAmount), prepared = await stripePrepare(saleId);
    await stripeResult(prepared.refundId, firstAmount);
    return { ...target, paymentId, refundId: prepared.refundId, saleId, authorize: async (id: string, key: string) => (await stripePrepare(id, { ...action("prepare_refund"), idempotencyKey: key })).refundId };
  }
  const fixture = provider === "alipay" ? createAlipayRefundBusinessFixture(context, () => order(subtotal)) : createWechatpayRefundBusinessFixture(context, () => order(subtotal));
  const s = await fixture("refund_only", firstAmount);
  if (provider === "wechatpay") s.state("SUCCESS");
  // This fixture creates a 100-unit item; this order is split equally between two stores.
  await db.query("update order_items set unit_price=$2,line_total=$2 where id=$1", [s.itemId, subtotal]);
  const result = await s.prepare();
  expect((await s.service().reconcile(result.refundId)).status).toBe("waiting");
  expect((await s.service().reconcile(result.refundId)).status).toBe("succeeded");
  expect((await db.query("select status from payment_refunds where id=$1", [result.refundId])).rows[0]).toEqual({ status: "succeeded" });
  return { orderId: s.orderId, fulfillmentId: s.fulfillmentId, paymentId: s.paymentId, saleId: s.saleId, refundId: result.refundId,
    authorize: async (id: string, key: string) => (await s.service().prepare(s.principal, id, key)).refundId };
}

async function facts(id: string) {
  return (await db.query(`select status,version::int,approved_amount::text,
    (select count(*)::int from payment_refunds where after_sale_id=$1) refunds,
    (select count(*)::int from after_sale_events where request_id=$1) events,
    (select count(*)::int from after_sale_idempotency where response_id=$1) receipts,
    (select count(*)::int from payment_refund_commands where after_sale_id=$1) commands,
    (select count(*)::int from commerce_outbox where aggregate_id=$1) notifications
    from after_sale_requests where id=$1`, [id])).rows[0];
}

// Historical reservation fixtures intentionally do not infer refund availability from ticket status.
async function reserve(tx: QueryExecutor, s: { orderId: string; fulfillmentId: string; paymentId: string }, amount: number, status: string, currency = "CNY") {
  const saleId = randomUUID(), refundId = randomUUID();
  const inventory = await bindRefundInventoryAuthority(tx, { ...scope(s), id: saleId, request_type: "refund_only" }, amount);
  await tx.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount)
    select $1,$2,$3,$4,$5,store_id,'refund_only','resolved','synthetic','Historical synthetic reservation',$6,$6 from order_fulfillments where id=$4`,
  [saleId, `AS-${saleId}`, s.orderId, s.fulfillmentId, buyer.accountId, amount]);
  await tx.query(`insert into payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,
    inventory_action,inventory_scope_kind,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint)
    values($1,$2,$3,$4,$5,'synthetic_legacy',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
  [refundId, `RF-${refundId}`, saleId, s.orderId, s.paymentId, amount, currency, status,
    inventory.action, inventory.scopeKind, inventory.scopeAmount, inventory.expectedItemCount, inventory.reason, inventory.fulfillmentRefundComplete, inventory.fingerprint]);
  await insertRefundInventoryAuthorityItems(tx, refundId, inventory);
  return refundId;
}
function scope(s: { orderId: string; fulfillmentId: string }) { return { order_id: s.orderId, fulfillment_id: s.fulfillmentId }; }
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { resolve, promise }; }

suite.sequential("refund fulfillment amount authority", () => {
  beforeAll(async () => {
    const connection = new URL(url!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Refund cap tests require loopback PostgreSQL");
    root = createPostgresDatabase({ connectionString: connection.toString() }); await root.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations);
    sales = createPostgresAfterSalesRepository(db); payments = createPostgresPaymentRepository(db, { deploymentScope: "synthetic-refund-cap", providerCode: "unconfigured" });
    for (const actor of [buyer, merchant, admin, otherMerchant]) await sales.ensurePrincipal(actor);
    for (const [id, owner] of [[storeId, merchant.accountId], [otherStoreId, otherMerchant.accountId]]) await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [id, owner, `store-${id}`]);
  }, 90_000);
  afterAll(async () => { await db?.close(); if (root) { try { if (created) await root.query(`drop database ${databaseName}`); } finally { await root.close(); } } });

  it.each(["stripe", "alipay", "wechatpay"] as const)("%s rejects a second refund exceeding this store's balance, even when the payment has sufficient balance", async provider => {
    const s = await setup(provider), id = await approved(s.fulfillmentId, 20, true), before = await facts(id);
    await expect(s.authorize(id, randomUUID())).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_FULFILLMENT_AVAILABLE" });
    expect(await facts(id)).toEqual(before);
    expect((await db.query("select sum(amount)::text as amount from payment_refunds where payment_id=$1 and status='succeeded'", [s.paymentId])).rows[0]).toEqual({ amount: "40.00" });
  });

  it.each(["stripe", "alipay", "wechatpay"] as const)("%s accepts the exact remaining fulfillment amount and replays its original authorization", async provider => {
    const s = await setup(provider), id = await approved(s.fulfillmentId, 10), key = randomUUID();
    const refundId = await s.authorize(id, key), before = await facts(id);
    expect(await s.authorize(id, key)).toBe(refundId); expect(await facts(id)).toEqual(before);
    expect((await db.query("select amount::text,status from payment_refunds where id=$1", [refundId])).rows[0]).toEqual({ amount: "10.00", status: "processing" });
  });

  it.each(["pending", "processing", "succeeded"])("counts a stored %s reservation regardless of its provider or ticket status", async status => {
    const s = await setup("stripe"); await reserve(db, s, 6, status);
    const id = await approved(s.fulfillmentId, 10, true), before = await facts(id);
    await expect(s.authorize(id, randomUUID())).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_FULFILLMENT_AVAILABLE" });
    expect(await facts(id)).toEqual(before);
  });

  it("does not reserve funds for a confirmed failure and allows a same-refund retry exactly once", async () => {
    const s = await setup("stripe"); await reserve(db, s, 6, "failed");
    const id = await approved(s.fulfillmentId, 10), refundId = await s.authorize(id, randomUUID());
    await stripeResult(refundId, 10, "failed");
    const input = action("retry_refund"), retried = await stripePrepare(id, input), before = await facts(id);
    expect(retried.refundId).toBe(refundId); expect((await stripePrepare(id, input)).refundId).toBe(refundId);
    expect(await facts(id)).toEqual(before);
    expect((await db.query("select attempt_count from payment_refunds where id=$1", [refundId])).rows[0]).toEqual({ attempt_count: 2 });
  });

  it("rechecks the fulfillment budget on a failed refund retry before scheduling another command", async () => {
    const s = await setup("stripe"), id = await approved(s.fulfillmentId, 10), refundId = await s.authorize(id, randomUUID());
    await stripeResult(refundId, 10, "failed"); await reserve(db, s, 1, "processing");
    const before = await facts(id);
    await expect(stripePrepare(id, action("retry_refund"))).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_FULFILLMENT_AVAILABLE" });
    expect(await facts(id)).toEqual(before);
    expect((await db.query("select status,attempt_count from payment_refunds where id=$1", [refundId])).rows[0]).toEqual({ status: "failed", attempt_count: 1 });
  });

  it("does not deduct another store's refund from this fulfillment's balance", async () => {
    const s = await setup("stripe"), otherId = String((await db.query("select id from order_fulfillments where order_id=$1 and store_id=$2", [s.orderId, otherStoreId])).rows[0]!.id);
    await reserve(db, { ...s, fulfillmentId: otherId }, 40, "succeeded");
    const id = await approved(s.fulfillmentId, 10);
    await expect(s.authorize(id, randomUUID())).resolves.toBeTypeOf("string");
  });

  it("uses exact database cents for partial refunds", async () => {
    const s = await setup("stripe", 0.1, 0.3), id = await approved(s.fulfillmentId, 0.2);
    await expect(s.authorize(id, randomUUID())).resolves.toBeTypeOf("string");
    await expect(db.run(tx => assertRefundFulfillmentAmount(tx, scope(s), 0.01))).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_FULFILLMENT_AVAILABLE" });
  });

  it("rejects mixed-currency evidence instead of adding amounts in different units", async () => {
    const s = await setup("stripe"); await reserve(db, s, 1, "succeeded", "USD");
    await expect(db.run(tx => assertRefundFulfillmentAmount(tx, scope(s), 1))).rejects.toMatchObject({ code: "REFUND_FULFILLMENT_BINDING_CONFLICT" });
  });

  it("does not confuse an order id with another fulfillment's ownership", async () => {
    const s = await setup("stripe");
    await expect(db.run(tx => assertRefundFulfillmentAmount(tx, { ...scope(s), order_id: randomUUID() }, 1))).rejects.toMatchObject({ code: "REFUND_FULFILLMENT_NOT_FOUND" });
  });

  it("serializes concurrent reservations and sees the first transaction's commit after waiting", async () => {
    const s = await setup("stripe"), locked = deferred(), release = deferred(), secondStarted = deferred();
    const first = db.run(async tx => { await assertRefundFulfillmentAmount(tx, scope(s), 6); locked.resolve(); await release.promise; await reserve(tx, s, 6, "processing"); });
    await locked.promise;
    const second = db.run(async tx => { secondStarted.resolve(); await assertRefundFulfillmentAmount(tx, scope(s), 6); await reserve(tx, s, 6, "processing"); });
    const outcome = Promise.allSettled([first, second]); await secondStarted.promise; release.resolve();
    const results = await outcome;
    expect(results[0].status).toBe("fulfilled"); expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "REFUND_AMOUNT_EXCEEDS_FULFILLMENT_AVAILABLE" } });
    expect((await db.query("select sum(amount)::text as amount from payment_refunds where payment_id=$1 and status in('pending','processing','succeeded')", [s.paymentId])).rows[0]).toEqual({ amount: "46.00" });
  });
});
