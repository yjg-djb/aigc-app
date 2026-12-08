// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { commerceFingerprint } from "../../server/context/commerce.ts";
import { actor, action, projectionFixtures, providers, type Case } from "../fixtures/refund-order-projection.ts";

const url = process.env.AFTER_SALES_TEST_DATABASE_URL, suite = url ? describe : describe.skip;
const databaseName = `refund_projection_${randomUUID().replaceAll("-", "")}`;
const buyer = actor("consumer"), merchant = actor("merchant"), admin = actor("admin"), storeId = randomUUID();
let root: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, created = false;
let f: ReturnType<typeof projectionFixtures>, http: Awaited<ReturnType<ReturnType<typeof projectionFixtures>["http"]>>;
const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { promise, resolve }; };
async function orderFact(id: string) { return (await db.query("select status,payment_status,refunded_at,version,payment_anomaly from orders where id=$1", [id])).rows[0]; }
async function snapshot(s: Case) {
  const queries = [
    ["select * from orders where id=$1", s.orderId], ["select * from payments where id=$1", s.paymentId],
    ["select * from payment_refunds where order_id=$1 order by id", s.orderId], ["select * from after_sale_requests where order_id=$1 order by id", s.orderId],
    ["select * from order_fulfillments where order_id=$1 order by id", s.orderId], ["select stock from product_variants where id=$1", s.variantId],
    ["select * from store_settlement_entries where order_id=$1 order by id", s.orderId],
    ["select * from payment_refund_inventory_effects where refund_id in(select id from payment_refunds where order_id=$1) order by refund_id", s.orderId],
    ["select * from commerce_outbox where aggregate_id=$1 order by id", s.saleId],
  ] as const;
  return Promise.all(queries.map(async ([sql, id]) => (await db.query(sql, [id])).rows));
}
async function merchantMove(actorId: string, id: string, name: Parameters<typeof action>[0]) { const input = action(name); return f.commerce().transitionMerchant(actorId, id, input, commerceFingerprint(input)); }
async function adminMove(id: string, name: Parameters<typeof action>[0]) { const input = action(name); return f.commerce().transitionAdmin(admin.accountId, id, input, commerceFingerprint(input)); }
function intercepted(predicate: (sql: string) => boolean, run: () => Promise<void>): Database {
  return { query: db.query.bind(db), health: db.health.bind(db), close: db.close.bind(db), run: operation => db.run(tx => operation({ query: (async (sql: string, params?: readonly unknown[]) => { if (predicate(sql)) await run(); return tx.query(sql, params); }) as QueryExecutor["query"] })) };
}

suite.sequential("authoritative refund order projection", () => {
  beforeAll(async () => {
    const connection = new URL(url!); if (connection.hostname !== "127.0.0.1" || connection.port !== "56437") throw Error("Synthetic loopback fixture only");
    root = createPostgresDatabase({ connectionString: connection.toString() }); await root.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; db = createPostgresDatabase({ connectionString: connection.toString() }); await applyPostgresMigrations(db, postgresSchemaMigrations);
    const sales = createPostgresAfterSalesRepository(db); for (const principal of [buyer, merchant, admin]) await sales.ensurePrincipal(principal);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `store-${storeId}`]);
    f = projectionFixtures(db, buyer, merchant, admin, storeId); http = await f.http();
  }, 90_000);
  afterAll(async () => { await http?.close(); await db?.close(); if (root) try { if (created) await root.query(`drop database ${databaseName}`); } finally { await root.close(); } });

  it("serializes Stripe worker completion with a webhook on the same refund without duplicate effects", async () => {
    const s = await f.setup("stripe"), id = await s.authorize(), worker = "phase27-worker";
    const command = await f.sales.claimRefundCommand(worker, 60, "stripe"); expect(command!.refundId).toBe(id);
    const result = { provider: "stripe" as const, localRefundId: id, providerRefundId: `synthetic-${id}`, providerEventId: randomUUID(), status: "succeeded" as const,
      amount: 100, currency: "CNY", failureCode: null, failureMessage: null, occurredAt: new Date().toISOString(), payloadHash: "c".repeat(64), verificationMethod: "provider_api" as const, signatureVerified: false };
    const results = await Promise.allSettled([f.sales.completeRefundCommand(command!.id, worker, command!.attemptCount, result), s.apply(id)]);
    expect(results[1]!.status).toBe("fulfilled");
    if (results[0]!.status === "rejected") expect(results[0].reason).toMatchObject({ code: "REFUND_COMMAND_LEASE_LOST" });
    await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
    expect((await db.query("select stock from product_variants where id=$1", [s.variantId])).rows[0]).toEqual({ stock: 11 });
    expect((await db.query("select count(*)::int n from store_settlement_entries where payment_refund_id=$1", [id])).rows[0]).toEqual({ n: 2 });
    expect((await db.query("select status from payment_refund_commands where id=$1", [command!.id])).rows[0]).toEqual({ status: "completed" });
  });

  it.each(providers)("%s exposes confirmed full refund in order detail, list and payment authority; replay preserves version/time", async provider => {
    const s = await f.setup(provider), id = await s.authorize(); await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" });
    await s.observe(id); await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" }); await s.apply(id);
    await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
    const before = await orderFact(s.orderId); expect(before!.refunded_at).not.toBeNull(); await s.apply(id); expect(await orderFact(s.orderId)).toEqual(before);
    expect((await db.query("select stock from product_variants where id=$1", [s.variantId])).rows[0]).toEqual({ stock: 11 });
    expect((await db.query("select count(*)::int n from store_settlement_entries where payment_refund_id=$1", [id])).rows[0]).toEqual({ n: 2 });
  });

  it.each(providers)("%s keeps a confirmed partial refund paid and does not expose payments.partially_refunded as an order enum", async provider => {
    const s = await f.setup(provider, 50), id = await s.authorize(); await s.complete(id);
    await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" }); expect((await orderFact(s.orderId))!.refunded_at).toBeNull();
    expect((await db.query("select status from payments where id=$1", [s.paymentId])).rows[0]).toEqual({ status: "partially_refunded" });
  });

  it("projects two sequential partial refunds only when their exact sum covers the original payment", async () => {
    const s = await f.setup("stripe", 40), first = await s.authorize(); await s.complete(first); await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" });
    const sale = await f.addSale(s.orderId, s.fulfillmentId, 60), second = await s.authorize(sale); await s.complete(second);
    await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
    // Neither partial ticket grants an order-wide inventory restoration authority.
    expect((await db.query("select status from order_fulfillments where id=$1", [s.fulfillmentId])).rows[0]).toEqual({ status: "paid" });
    await expect(merchantMove(merchant.accountId, s.fulfillmentId, "start_processing")).rejects.toMatchObject({ code: "ORDER_ACTION_STATE_CONFLICT" });
    await expect(adminMove(s.orderId, "start_processing")).rejects.toMatchObject({ code: "ORDER_ACTION_STATE_CONFLICT" });
  });

  it("keeps unrefunded shipping as paid even when the only fulfillment is fully refunded", async () => {
    const s = await f.setup("stripe", 90); await db.query("update orders set subtotal=90,shipping_fee=10 where id=$1", [s.orderId]);
    await db.query("update order_fulfillments set subtotal=90 where id=$1", [s.fulfillmentId]); await db.query("update order_items set unit_price=90,line_total=90 where id=$1", [s.itemId]);
    await s.complete(await s.authorize()); await http.assertOrder(s.orderId, { status: "completed", payment_status: "paid" }); expect((await orderFact(s.orderId))!.refunded_at).toBeNull();
  });

  it("allows the remaining store to finish without reviving its refunded sibling", async () => {
    const s = await f.setup("stripe", 50), other = await f.split(s); await s.complete(await s.authorize());
    for (const name of ["start_processing", "ship"] as const) await merchantMove(other.otherMerchant.accountId, other.otherFulfillment, name);
    const receiptKey = randomUUID(); await f.commerce().confirmReceipt(buyer.accountId, other.otherFulfillment, { idempotencyKey: receiptKey }, commerceFingerprint({ id: other.otherFulfillment, action: "confirm_receipt" })); // Buyer completes; stores cannot.
    await http.assertOrder(s.orderId, { status: "completed", payment_status: "paid" });
    expect((await db.query("select status from order_fulfillments where id=$1", [s.fulfillmentId])).rows[0]).toEqual({ status: "refunded" });
  });

  it("blocks platform progression when a buyer cancellation is still open", async () => {
    const s = await f.setup("stripe", 50); await f.split(s);
    await expect(adminMove(s.orderId, "start_processing")).rejects.toMatchObject({ code: "FULFILLMENT_CANCELLATION_PENDING" });
    await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" });
  });

  it.each(["refunded", "cancelled", "completed"])("platform progression preserves a %s fulfillment", async terminal => {
    const s = await f.setup("stripe", 50, terminal === "refunded" ? "cancel_refund" : "refund_only"); await f.split(s);
    if (terminal === "refunded") await s.complete(await s.authorize()); else await db.query("update order_fulfillments set status=$2 where id=$1", [s.fulfillmentId, terminal]);
    for (const name of ["start_processing", "ship", "complete"] as const) await adminMove(s.orderId, name);
    await http.assertOrder(s.orderId, { status: "completed", payment_status: "paid" });
    expect((await db.query("select status from order_fulfillments where id=$1", [s.fulfillmentId])).rows[0]).toEqual({ status: terminal });
  });

  it("serializes two stores refunding the same original payment and sums the committed sibling refund", async () => {
    const s = await f.setup("stripe", 50), other = await f.split(s), first = await s.authorize();
    const secondSale = await f.addSale(s.orderId, other.otherFulfillment, 50, "cancel_refund"), second = await s.authorize(secondSale);
    const held = deferred(), release = deferred(); let once = false;
    const holding = intercepted(sql => sql.includes("update payment_refunds set status") && !once, async () => { once = true; held.resolve(); await release.promise; });
    const a = s.apply(first, holding); await held.promise; const b = s.apply(second); const all = Promise.allSettled([a, b]); release.resolve();
    expect((await all).map(result => result.status)).toEqual(["fulfilled", "fulfilled"]);
    await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
    expect((await db.query("select sum(amount)::text amount from payment_refunds where order_id=$1 and status='succeeded'", [s.orderId])).rows[0]).toEqual({ amount: "100.00" });
  });

  it("serializes fulfillment progression behind a refund and rejects resurrection without deadlock", async () => {
    const s = await f.setup("stripe"), id = await s.authorize(), held = deferred(), release = deferred(); let once = false;
    const holding = intercepted(sql => sql.includes("update payment_refunds set status") && !once, async () => { once = true; held.resolve(); await release.promise; });
    const refund = s.apply(id, holding); await held.promise; const ship = merchantMove(merchant.accountId, s.fulfillmentId, "start_processing");
    const all = Promise.allSettled([refund, ship]); release.resolve(); const results = await all;
    expect(results[0]!.status).toBe("fulfilled"); expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "ORDER_ACTION_STATE_CONFLICT" } });
    await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
  });

  it.each(["alipay", "wechatpay"] as const)("%s recovers a lost refund response from saved original query through a fresh repository", async provider => {
    const s = await f.setup(provider), id = await s.authorize(); s.lose(); await expect(s.observe(id)).rejects.toThrow();
    await s.apply(id); await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" });
    await s.observe(id); await s.apply(id); await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
    expect(s.calls).toHaveLength(2);
  });

  it("does not roll back a confirmed refund for delayed pending or failed refund events", async () => {
    const s = await f.setup("stripe"), id = await s.authorize(); await f.stripeResult(id, "pending"); await http.assertOrder(s.orderId, { status: "paid", payment_status: "paid" });
    await s.complete(id); const before = await orderFact(s.orderId); await f.stripeResult(id, "failed"); await f.stripeResult(id, "pending"); expect(await orderFact(s.orderId)).toEqual(before);
  });

  it("keeps refunded order authority on late original and additional collection success callbacks", async () => {
    const s = await f.setup("stripe"), id = await s.authorize(), extra = randomUUID();
    await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,100,10000,'CNY','pending')", [extra, s.orderId, `extra-${extra}`]);
    await s.complete(id); const before = await orderFact(s.orderId);
    const fact = { provider: "stripe", providerPaymentId: `synthetic-stripe-${s.paymentId}`, providerEventId: randomUUID(), status: "succeeded" as const,
      amountMinor: 10000, currency: "CNY", occurredAt: new Date().toISOString(), payloadHash: "d".repeat(64), verificationMethod: "webhook_signature" as const, signatureVerified: true, failureCode: null, metadata: {} };
    await f.payments.applyProviderFact(fact); expect(await orderFact(s.orderId)).toEqual(before);
    expect(await f.payments.applyProviderFact({ ...fact, providerPaymentId: `extra-${extra}`, providerEventId: randomUUID() })).toMatchObject({ applied: false, outcome: "duplicate_succeeded" });
    await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
    expect((await orderFact(s.orderId))!.refunded_at).toEqual(before!.refunded_at);
  });

  it.each(providers)("%s rolls back refund, inventory, payment, order and settlement together when its final persistence write fails", async provider => {
    const s = await f.setup(provider), id = await s.authorize(); await s.observe(id); const before = await snapshot(s);
    const failing = intercepted(sql => sql.includes(provider === "stripe" ? "update payment_refund_commands set status='completed'" : "insert into commerce_outbox"), async () => { throw Error("Synthetic final persistence failure"); });
    await expect(s.apply(id, failing)).rejects.toThrow("Synthetic final persistence failure"); expect(await snapshot(s)).toEqual(before);
    await s.apply(id); await http.assertOrder(s.orderId, { status: "refunded", payment_status: "refunded" });
  });

  it.each(["order_total", "order_currency", "payment_minor", "duplicate_settled_source", "payment_anomaly"])("rejects %s ambiguity with no partial financial projection", async fault => {
    const s = await f.setup("stripe"), id = await s.authorize();
    if (fault === "order_total") await db.query("update orders set total=101 where id=$1", [s.orderId]);
    if (fault === "order_currency") await db.query("update orders set currency='USD' where id=$1", [s.orderId]);
    if (fault === "payment_minor") await db.query("update payments set amount_minor=9999 where id=$1", [s.paymentId]);
    if (fault === "duplicate_settled_source") await db.query("insert into payments(order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,'stripe',$2,100,10000,'CNY','succeeded')", [s.orderId, `extra-${randomUUID()}`]);
    if (fault === "payment_anomaly") await db.query("update orders set payment_anomaly='duplicate_succeeded' where id=$1", [s.orderId]);
    const before = await snapshot(s); await expect(s.apply(id)).rejects.toMatchObject({ code: "REFUND_ORDER_PROJECTION_CONFLICT" }); expect(await snapshot(s)).toEqual(before);
  });

  it.each(["cancelled", "pending_payment", "refunding"])("rejects inconsistent parent %s instead of promoting it to refunded", async status => {
    const s = await f.setup("stripe"), id = await s.authorize();
    if (status === "refunding") await db.query("update orders set payment_status='refunding' where id=$1", [s.orderId]);
    else await db.query("update orders set status=$2 where id=$1", [s.orderId, status]);
    const before = await snapshot(s); await expect(s.apply(id)).rejects.toMatchObject({ code: "REFUND_ORDER_PROJECTION_CONFLICT" }); expect(await snapshot(s)).toEqual(before);
  });
});
