// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, type AfterSaleActionInput } from "../../server/context/after-sales.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresPaymentRepository } from "../../server/storage/postgres/payment-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { bindRefundInventoryAuthority, insertRefundInventoryAuthorityItems } from "../../server/storage/postgres/refund-inventory-effects.ts";
import { assertRefundFulfillmentAmount } from "../../server/storage/postgres/refund-fulfillment-amount.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { createAlipayRefundBusinessFixture } from "../fixtures/alipay-refund-business-contracts.ts";
import { createWechatpayRefundBusinessFixture } from "../fixtures/wechatpay-refund-business-contracts.ts";
import { createPostgresRefundItemAllocationRepository } from "../../server/storage/postgres/refund-item-allocation-repository.ts";
import { installRefundItemAllocationSchema } from "../../server/storage/postgres/refund-item-allocation-schema.ts";
import type { RefundItemAllocationInput } from "../../server/context/refund-item-allocation.ts";
import { createRefundItemAllocationService } from "../../server/orchestration/refund-item-allocation-service.ts";
import { createRefundItemAllocationRoutes } from "../../server/api/routes/refund-item-allocation-routes.ts";
import { permissionsFor } from "../../server/context/platform-governance.ts";

const url = process.env.AFTER_SALES_TEST_DATABASE_URL, suite = url ? describe : describe.skip;
const databaseName = `refund_item_test_${randomUUID().replaceAll("-", "")}`;
let root: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, created = false;
let sales: ReturnType<typeof createPostgresAfterSalesRepository>, payments: ReturnType<typeof createPostgresPaymentRepository>;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-item-refund",
  email: null, displayName: "Synthetic", avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [] });
const buyer = principal("consumer"), merchant = principal("merchant"), admin = principal("admin"), storeId = randomUUID();
const reviewer = principal("admin");
const allocations = () => createPostgresRefundItemAllocationRepository(db);
async function allocationPlan(s: Scope, refundId: string, itemAmount = 20): Promise<RefundItemAllocationInput> {
  const snapshot = await allocations().readRefund(refundId);
  return { sourceFingerprint: snapshot.sourceFingerprint, items: snapshot.source.items.map(row => ({ orderItemId: row.orderItemId,
    amountMinor: row.orderItemId === s.itemId ? Math.round(itemAmount * 100) : snapshot.source.amountMinor - Math.round(itemAmount * 100) })),
    reason: "Synthetic independently checked allocation", evidenceRef: "synthetic-ticket-allocation-1", idempotencyKey: randomUUID() };
}
const review = (decision: "approve" | "reject" = "approve") => ({ decision, note: "Synthetic independent financial review", idempotencyKey: randomUUID() });
const action = (name: string, amount: number | null = null): AfterSaleActionInput => ({ action: name, approvedAmount: amount, note: "Synthetic reviewed evidence", evidence: {}, logistics: {}, idempotencyKey: randomUUID() });
const context = () => ({ database: db, repository: payments, userId: buyer.accountId, storeId });
interface Scope { orderId: string; fulfillmentId: string; paymentId: string; itemId: string }
const scope = (s: Scope, itemId: string | null = s.itemId) => ({ order_id: s.orderId, fulfillment_id: s.fulfillmentId, order_item_id: itemId, request_type: "refund_only" });

async function order() {
  const orderId = randomUUID(), fulfillmentId = randomUUID();
  await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,payment_due_at)
    values($1,$2,$3,'pending_payment','unpaid',100,100,'CNY',$4,repeat('a',64),now()+interval '30 minutes')`, [orderId, `OD-${orderId}`, buyer.accountId, randomUUID()]);
  await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','pending_payment',100)", [fulfillmentId, orderId, storeId]);
  return { orderId, fulfillmentId };
}
async function item(orderId: string, fulfillmentId: string, amount: number) {
  const id = randomUUID();
  await db.query("insert into order_items(id,order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,'Synthetic item',$5,1,$5,$6)", [id, orderId, fulfillmentId, storeId, amount, randomUUID()]);
  return id;
}
async function approved(fulfillmentId: string, itemId: string, amount: number) {
  const input = { fulfillmentId, requestType: "refund_only" as const, reasonCode: "quality", reason: "Synthetic quality evidence", evidence: {}, idempotencyKey: randomUUID() };
  const id = (await sales.create(buyer.accountId, input, afterSaleFingerprint(input))).item.id;
  // The public consumer input is still fulfillment-only. Model an existing reviewed item-scoped ticket.
  await db.query("update after_sale_requests set order_item_id=$2 where id=$1", [id, itemId]);
  const accept = action("accept"), approve = action("approve", amount);
  await sales.transition(merchant.accountId, "merchant", id, accept, afterSaleFingerprint(accept));
  await sales.transition(admin.accountId, "platform", id, approve, afterSaleFingerprint(approve));
  return id;
}
async function stripePrepare(id: string, input = action("prepare_refund")) {
  await sales.prepareRefund(admin.accountId, id, input, afterSaleFingerprint(input));
  return String((await db.query("select id from payment_refunds where after_sale_id=$1", [id])).rows[0]!.id);
}
async function stripeResult(refundId: string, amount: number, status: "succeeded" | "failed" = "succeeded") {
  return sales.applyProviderResult({ provider: "stripe", localRefundId: refundId, providerRefundId: `synthetic-${refundId}`, providerEventId: randomUUID(), status,
    failureCode: status === "failed" ? "synthetic_failure" : null, failureMessage: null, amount, currency: "CNY", occurredAt: new Date().toISOString(),
    payloadHash: "a".repeat(64), verificationMethod: "provider_api", signatureVerified: false });
}
async function setup(provider: "stripe" | "alipay" | "wechatpay" = "stripe", amount = 20, itemAmount = 30) {
  if (provider === "stripe") {
    const s = await order(), paymentId = randomUUID();
    await db.query("update orders set status='paid',payment_status='paid' where id=$1", [s.orderId]);
    await db.query("update order_fulfillments set status='paid' where id=$1", [s.fulfillmentId]);
    const itemId = await item(s.orderId, s.fulfillmentId, itemAmount), otherItemId = itemAmount < 100 ? await item(s.orderId, s.fulfillmentId, 100 - itemAmount) : null;
    await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,100,10000,'CNY','succeeded')", [paymentId, s.orderId, `synthetic-${paymentId}`]);
    const saleId = await approved(s.fulfillmentId, itemId, amount);
    return { ...s, paymentId, itemId, otherItemId, saleId,
      authorize: (id: string = saleId, key: string = randomUUID()) => stripePrepare(id, { ...action("prepare_refund"), idempotencyKey: key }),
      settle: async (refundId: string) => { await stripeResult(refundId, amount); } };
  }
  const fixture = provider === "alipay" ? createAlipayRefundBusinessFixture(context, order) : createWechatpayRefundBusinessFixture(context, order);
  const s = await fixture("refund_only", amount);
  if (provider === "wechatpay") s.state("SUCCESS");
  await db.query("update order_items set unit_price=$2,line_total=$2 where id=$1", [s.itemId, itemAmount]);
  const otherItemId = itemAmount < 100 ? await item(s.orderId, s.fulfillmentId, 100 - itemAmount) : null;
  await db.query("update after_sale_requests set order_item_id=$2 where id=$1", [s.saleId, s.itemId]);
  return { orderId: s.orderId, fulfillmentId: s.fulfillmentId, paymentId: s.paymentId, itemId: s.itemId, otherItemId, saleId: s.saleId,
    authorize: async (id: string = s.saleId, key: string = randomUUID()) => (await s.service().prepare(s.principal, id, key)).refundId,
    settle: async (refundId: string) => { expect((await s.service().reconcile(refundId)).status).toBe("waiting"); expect((await s.service().reconcile(refundId)).status).toBe("succeeded"); } };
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
async function reserve(s: Scope, amount: number, status = "succeeded", itemId: string | null = s.itemId, tx: QueryExecutor = db) {
  const saleId = randomUUID(), refundId = randomUUID(), inventory = await bindRefundInventoryAuthority(tx, scope(s, itemId), amount);
  await tx.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,order_item_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount)
    values($1,$2,$3,$4,$5,$6,$7,'refund_only','resolved','synthetic','Historical synthetic reservation',$8)`,
  [saleId, `AS-${saleId}`, s.orderId, s.fulfillmentId, itemId, buyer.accountId, storeId, amount]);
  await tx.query(`insert into payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,
    inventory_action,inventory_scope_kind,inventory_scope_order_item_id,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint)
    values($1,$2,$3,$4,$5,'synthetic_legacy',$6,'CNY',$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
  [refundId, `RF-${refundId}`, saleId, s.orderId, s.paymentId, amount, status, inventory.action, inventory.scopeKind, inventory.orderItemId,
    inventory.scopeAmount, inventory.expectedItemCount, inventory.reason, inventory.fulfillmentRefundComplete, inventory.fingerprint]);
  await insertRefundInventoryAuthorityItems(tx, refundId, inventory);
  return { refundId, saleId };
}
function deferred() { let resolve!: () => void; const promise = new Promise<void>(done => { resolve = done; }); return { resolve, promise }; }

suite.sequential("order-item refund amount authority", () => {
  beforeAll(async () => {
    const connection = new URL(url!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Item refund tests require loopback PostgreSQL");
    root = createPostgresDatabase({ connectionString: connection.toString() }); await root.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations); sales = createPostgresAfterSalesRepository(db);
    await installRefundItemAllocationSchema(db);
    payments = createPostgresPaymentRepository(db, { deploymentScope: "synthetic-item-refund", providerCode: "unconfigured" });
    for (const actor of [buyer, merchant, admin, reviewer]) await sales.ensurePrincipal(actor);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `store-${storeId}`]);
  }, 90_000);
  afterAll(async () => { await db?.close(); if (root) { try { if (created) await root.query(`drop database ${databaseName}`); } finally { await root.close(); } } });

  it.each(["stripe", "alipay", "wechatpay"] as const)("%s rejects 40 against a 30 item even when its fulfillment has 100", async provider => {
    const s = await setup(provider, 40), before = await facts(s.saleId);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" }); expect(await facts(s.saleId)).toEqual(before);
  });
  it.each(["stripe", "alipay", "wechatpay"] as const)("%s rejects a second 20 refund after the 30 item has already refunded 20", async provider => {
    const s = await setup(provider); await s.settle(await s.authorize());
    const id = await approved(s.fulfillmentId, s.itemId, 20), before = await facts(id);
    await expect(s.authorize(id)).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" }); expect(await facts(id)).toEqual(before);
  });
  it.each(["stripe", "alipay", "wechatpay"] as const)("%s accepts exactly the item's remaining 10 and replays without reserving twice", async provider => {
    const s = await setup(provider); await s.settle(await s.authorize());
    const id = await approved(s.fulfillmentId, s.itemId, 10), key = randomUUID(), refundId = await s.authorize(id, key), before = await facts(id);
    expect(await s.authorize(id, key)).toBe(refundId); expect(await facts(id)).toEqual(before);
  });
  it.each(["pending", "processing", "succeeded"])("counts a %s item reservation regardless of provider or closed ticket status", async status => {
    const s = await setup(); await reserve(s, 20, status); const before = await facts(s.saleId);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" }); expect(await facts(s.saleId)).toEqual(before);
  });
  it("does not reserve a failed refund or another item's money", async () => {
    const s = await setup(); await reserve(s, 20, "failed"); await reserve(s, 60, "succeeded", s.otherItemId);
    await expect(s.authorize()).resolves.toBeTypeOf("string");
  });
  it("requires allocation evidence before mixing a multi-item fulfillment refund with an item refund", async () => {
    const s = await setup(); await reserve(s, 10, "succeeded", null); const before = await facts(s.saleId);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ITEM_ALLOCATION_REQUIRED" }); expect(await facts(s.saleId)).toEqual(before);
  });
  it("can attribute a fulfillment refund whose immutable evidence contains exactly one item", async () => {
    const s = await setup("stripe", 80, 100); await reserve(s, 20, "succeeded", null);
    await expect(s.authorize()).resolves.toBeTypeOf("string");
  });
  it("keeps fulfillment-wide refunds bounded after an item refund without inventing quantity authority", async () => {
    const s = await setup("stripe", 80); await reserve(s, 20);
    await db.query("update after_sale_requests set order_item_id=null where id=$1", [s.saleId]);
    const id = await s.authorize(); expect((await db.query("select inventory_action,fulfillment_refund_complete from payment_refunds where id=$1", [id])).rows[0]).toEqual({ inventory_action: "none", fulfillment_refund_complete: false });
  });
  it("uses immutable refund scope when a historical ticket's item reference changes", async () => {
    const s = await setup(), prior = await reserve(s, 20); await db.query("update after_sale_requests set order_item_id=$2 where id=$1", [prior.saleId, s.otherItemId]);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" });
  });
  it("does not adopt a higher current item price after previous refund authority was frozen", async () => {
    const s = await setup(); await reserve(s, 20); await db.query("update order_items set unit_price=40,line_total=40 where id=$1", [s.itemId]);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ORDER_ITEM_AMOUNT_CHANGED" });
  });
  it("rechecks the item remainder before scheduling a failed refund retry", async () => {
    const s = await setup(), refundId = await s.authorize(); await stripeResult(refundId, 20, "failed"); await reserve(s, 15); const before = await facts(s.saleId);
    await expect(stripePrepare(s.saleId, action("retry_refund"))).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" }); expect(await facts(s.saleId)).toEqual(before);
    expect((await db.query("select status,attempt_count from payment_refunds where id=$1", [refundId])).rows[0]).toEqual({ status: "failed", attempt_count: 1 });
  });
  it("rejects retry scope changes instead of charging a different item's budget", async () => {
    const s = await setup(), refundId = await s.authorize(); await stripeResult(refundId, 20, "failed");
    await db.query("update after_sale_requests set order_item_id=$2 where id=$1", [s.saleId, s.otherItemId]); const before = await facts(s.saleId);
    await expect(stripePrepare(s.saleId, action("retry_refund"))).rejects.toMatchObject({ code: "REFUND_RETRY_BINDING_CONFLICT" }); expect(await facts(s.saleId)).toEqual(before);
  });
  it("allows an unchanged failed-refund retry and its idempotent replay", async () => {
    const s = await setup(), refundId = await s.authorize(); await stripeResult(refundId, 20, "failed"); const body = action("retry_refund");
    expect(await stripePrepare(s.saleId, body)).toBe(refundId); const before = await facts(s.saleId);
    expect(await stripePrepare(s.saleId, body)).toBe(refundId); expect(await facts(s.saleId)).toEqual(before);
  });
  it("does not reject projection of already-authorized provider money after another reservation", async () => {
    const s = await setup(), refundId = await s.authorize(), prior = await reserve(s, 10);
    // The earlier refund as production records it (same provider as the payment, its after-sale confirmed). The
    // order projection (8fbfeae9d, 2026-10-05) deliberately refuses an ambiguous history, e.g. a refund under another
    // provider label on an after-sale that was never refund_confirmed; that synthetic shape does not occur live.
    await db.query("update payment_refunds set provider='stripe' where id=$1", [prior.refundId]);
    await db.query("update after_sale_requests set status='refund_confirmed',refund_confirmed_at=now() where id=$1", [prior.saleId]);
    await expect(stripeResult(refundId, 20)).resolves.toMatchObject({ applied: true });
    expect((await db.query("select status from payment_refunds where id=$1", [refundId])).rows[0]).toEqual({ status: "succeeded" });
  });
  it("rejects an item owned by a different fulfillment", async () => {
    const s = await setup(), other = await setup(); await db.query("update after_sale_requests set order_item_id=$2 where id=$1", [s.saleId, other.itemId]);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_INVENTORY_ITEM_SCOPE_INVALID" });
  });
  it("does not omit a refund with a mismatched historical ticket order", async () => {
    const s = await setup(), prior = await reserve(s, 10), other = await setup(); await db.query("update after_sale_requests set order_id=$2 where id=$1", [prior.saleId, other.orderId]);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_FULFILLMENT_BINDING_CONFLICT" });
  });
  it("serializes item reservations even when the fulfillment budget could cover both", async () => {
    const s = await setup(), locked = deferred(), release = deferred(), started = deferred();
    const first = db.run(async tx => { await assertRefundFulfillmentAmount(tx, scope(s), 20); locked.resolve(); await release.promise; await reserve(s, 20, "processing", s.itemId, tx); });
    await locked.promise;
    const second = db.run(async tx => { started.resolve(); await assertRefundFulfillmentAmount(tx, scope(s), 20); await reserve(s, 20, "processing", s.itemId, tx); });
    const outcome = Promise.allSettled([first, second]); await started.promise; release.resolve(); const results = await outcome;
    expect(results[0].status).toBe("fulfilled"); expect(results[1]).toMatchObject({ status: "rejected", reason: { code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" } });
    expect((await db.query("select sum(amount)::text amount from payment_refunds where payment_id=$1", [s.paymentId])).rows[0]).toEqual({ amount: "20.00" });
  });

  it.each(["stripe", "alipay", "wechatpay"] as const)("%s uses only independently approved allocations for the exact item remainder", async provider => {
    const s = await setup(provider, 10), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const before = await facts(s.saleId), proposal = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ITEM_ALLOCATION_REQUIRED" });
    const approved = await repo.review(reviewer.accountId, proposal.item.id, review());
    expect(approved.item).toMatchObject({ status: "approved", requestedBy: admin.accountId, reviewedBy: reviewer.accountId });
    expect(await facts(s.saleId)).toEqual(before); // Allocation does not itself issue money, update a ticket, or restore stock.
    expect(await s.authorize()).toBeTypeOf("string");
  });
  it("does not borrow another item's balance after an allocation", async () => {
    const s = await setup("stripe", 11), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const plan = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    await repo.review(reviewer.accountId, plan.item.id, review());
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_AMOUNT_EXCEEDS_ORDER_ITEM_AVAILABLE" });
  });
  it("retains immutable evidence, review identity, and idempotent receipts", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null), repo = allocations(), body = await allocationPlan(s, prior.refundId);
    const created = await repo.propose(admin.accountId, prior.refundId, body), decision = review();
    expect(await repo.propose(admin.accountId, prior.refundId, body)).toMatchObject({ replayed: true, item: { id: created.item.id } });
    await expect(repo.propose(admin.accountId, prior.refundId, { ...body, evidenceRef: "synthetic-another-evidence" })).rejects.toMatchObject({ code: "REFUND_ALLOCATION_IDEMPOTENCY_CONFLICT" });
    await repo.review(reviewer.accountId, created.item.id, decision);
    expect(await repo.review(reviewer.accountId, created.item.id, decision)).toMatchObject({ replayed: true, item: { status: "approved" } });
    await expect(repo.review(reviewer.accountId, created.item.id, { ...decision, decision: "reject" })).rejects.toMatchObject({ code: "REFUND_ALLOCATION_IDEMPOTENCY_CONFLICT" });
    await expect(db.query("update refund_item_allocation.proposals set reason='changed evidence' where id=$1", [created.item.id])).rejects.toThrow("REFUND_ALLOCATION_IMMUTABLE");
    await expect(db.query("delete from refund_item_allocation.reviews where proposal_id=$1", [created.item.id])).rejects.toThrow("REFUND_ALLOCATION_IMMUTABLE");
    expect((await repo.readRefund(prior.refundId)).proposals).toHaveLength(1);
  });
  it("rejects self-review and allows a corrected proposal only after independent rejection", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null), repo = allocations(), body = await allocationPlan(s, prior.refundId);
    const created = await repo.propose(admin.accountId, prior.refundId, body);
    await expect(repo.review(admin.accountId, created.item.id, review())).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SELF_REVIEW_FORBIDDEN" });
    await expect(repo.propose(admin.accountId, prior.refundId, { ...body, idempotencyKey: randomUUID() })).rejects.toMatchObject({ code: "REFUND_ALLOCATION_ALREADY_ACTIVE" });
    await repo.review(reviewer.accountId, created.item.id, review("reject"));
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ITEM_ALLOCATION_REQUIRED" });
    expect((await repo.propose(admin.accountId, prior.refundId, { ...body, idempotencyKey: randomUUID() })).item.status).toBe("pending");
  });
  it.each(["sum", "missing", "foreign", "duplicate", "over-item"])("rejects %s allocation without partial evidence writes", async mismatch => {
    const s = await setup(), prior = await reserve(s, 40, "succeeded", null), repo = allocations(), body = await allocationPlan(s, prior.refundId);
    const items = body.items.map(item => ({ ...item }));
    if (mismatch === "sum") items[0]!.amountMinor++;
    if (mismatch === "missing") items.pop();
    if (mismatch === "foreign") items[0]!.orderItemId = randomUUID();
    if (mismatch === "duplicate") items[1]!.orderItemId = items[0]!.orderItemId;
    if (mismatch === "over-item") for (const item of items) item.amountMinor = item.orderItemId === s.itemId ? 3100 : 900;
    await expect(repo.propose(admin.accountId, prior.refundId, { ...body, items })).rejects.toMatchObject({ code: "REFUND_ALLOCATION_TOTAL_INVALID" });
    expect((await repo.readRefund(prior.refundId)).proposals).toEqual([]);
  });
  it("rechecks capacity at approval after previously failed money is confirmed by the provider", async () => {
    const s = await setup(), failed = await reserve(s, 20, "failed"), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    await db.query("update payment_refunds set status='succeeded' where id=$1", [failed.refundId]);
    await expect(repo.review(reviewer.accountId, created.item.id, review())).rejects.toMatchObject({ code: "REFUND_ALLOCATION_EXCEEDS_ITEM_AVAILABLE" });
    expect((await repo.get(created.item.id)).status).toBe("pending");
  });
  it("refuses changed source evidence at approval and still allows rejection for audit", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    await db.query("update order_items set unit_price=40,line_total=40 where id=$1", [s.itemId]);
    await expect(repo.review(reviewer.accountId, created.item.id, review())).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SOURCE_INVALID" });
    expect((await repo.review(reviewer.accountId, created.item.id, review("reject"))).item.status).toBe("rejected");
  });
  it("does not ignore unallocated refunds after approving only one of several", async () => {
    const s = await setup("stripe", 10), first = await reserve(s, 20, "succeeded", null), second = await reserve(s, 20, "succeeded", null), repo = allocations();
    for (const prior of [first, second]) {
      await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ITEM_ALLOCATION_REQUIRED" });
      const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId, 10));
      await repo.review(reviewer.accountId, created.item.id, review());
    }
    expect(await s.authorize()).toBeTypeOf("string");
  });
  it("serializes two concurrent reviewers so an allocation takes effect once", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    const results = await Promise.allSettled([repo.review(reviewer.accountId, created.item.id, review()), repo.review(randomUUID(), created.item.id, review())]);
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "REFUND_ALLOCATION_STATE_CONFLICT" } });
    expect((await db.query("select count(*)::int count from refund_item_allocation.reviews where proposal_id=$1", [created.item.id])).rows[0]?.count).toBe(1);
  });
  it("does not trust an approved allocation after source price changes", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    await repo.review(reviewer.accountId, created.item.id, review());
    await db.query("update order_items set unit_price=40,line_total=40 where id=$1", [s.itemId]);
    await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SOURCE_INVALID" });
  });
  it.each(["pending", "processing", "failed"])("does not allocate a %s refund", async status => {
    const s = await setup(), prior = await reserve(s, 20, status, null);
    await expect(allocations().readRefund(prior.refundId)).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SOURCE_INELIGIBLE" });
  });
  it("supports exact minor-unit allocations and verifies an already-installed schema", async () => {
    await installRefundItemAllocationSchema(db);
    const s = await setup("stripe", 0.2), prior = await reserve(s, 0.3, "succeeded", null), repo = allocations();
    const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId, 0.1));
    await repo.review(reviewer.accountId, created.item.id, review()); expect(await s.authorize()).toBeTypeOf("string");
  });
  it("fails closed when installed allocation evidence protections are disabled", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null);
    await db.query("alter table refund_item_allocation.proposals disable trigger allocation_proposal_immutable");
    try {
      await expect(allocations().readRefund(prior.refundId)).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SCHEMA_REQUIRED", statusCode: 503 });
      await expect(s.authorize()).rejects.toMatchObject({ code: "REFUND_ALLOCATION_SCHEMA_REQUIRED" });
    } finally { await db.query("alter table refund_item_allocation.proposals enable trigger allocation_proposal_immutable"); }
  });
  it("protects database evidence from direct self-review and leaves no partial review", async () => {
    const s = await setup(), prior = await reserve(s, 20, "succeeded", null), repo = allocations();
    const created = await repo.propose(admin.accountId, prior.refundId, await allocationPlan(s, prior.refundId));
    await expect(db.query(`insert into refund_item_allocation.reviews(proposal_id,refund_id,decision,reviewed_by,note,idempotency_key,request_fingerprint)
      values($1,$2,'approve',$3,'Synthetic direct self-review',$4,repeat('a',64))`, [created.item.id, prior.refundId, admin.accountId, randomUUID()])).rejects.toThrow("REFUND_ALLOCATION_SELF_REVIEW_FORBIDDEN");
    expect((await repo.get(created.item.id)).status).toBe("pending");
  });
  it("runs read, propose, independent review, replay and revocation through real HTTP and PostgreSQL", async () => {
    const s = await setup("stripe", 10), prior = await reserve(s, 20, "succeeded", null); let revoked = false;
    const service = createRefundItemAllocationService(allocations(), { access: async userId => ({ userId, roles: ["finance_operator"], permissions: revoked ? [] : permissionsFor(["finance_operator"]), source: "postgres" }) });
    const route = createRefundItemAllocationRoutes({ service, authenticate: async req => req.headers["x-synthetic-reviewer"] === "yes" ? reviewer : admin,
      readJsonBody: async req => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); return JSON.parse(Buffer.concat(chunks).toString("utf8")); },
      send: (res, status, body) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); },
    });
    const http = createServer(async (req, res) => {
      try { if (!await route({ req, res, url: new URL(req.url ?? "/", "http://127.0.0.1") })) { res.statusCode = 404; res.end(); } }
      catch (cause) { const error = cause as { statusCode?: number; code?: string }; res.statusCode = error.statusCode ?? 500; res.end(JSON.stringify({ code: error.code })); }
    });
    await new Promise<void>((resolve, reject) => { http.once("error", reject); http.listen(0, "127.0.0.1", resolve); });
    try {
      const address = http.address(); if (!address || typeof address === "string") throw Error("Missing local test port");
      const endpoint = `http://127.0.0.1:${address.port}/api/admin/refund-item-allocations`;
      const snapshot = await fetch(`${endpoint}/refunds/${prior.refundId}`); expect(snapshot.headers.get("Cache-Control")).toBe("no-store");
      const read = await snapshot.json(), plan = await allocationPlan(s, prior.refundId); expect(read.sourceFingerprint).toBe(plan.sourceFingerprint);
      const post = (path: string, body: object, key: string, independent = false) => fetch(`${endpoint}/${path}`, { method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key, ...(independent ? { "X-Synthetic-Reviewer": "yes" } : {}) }, body: JSON.stringify({ ...body, idempotency_key: key }) });
      const created = await post(`refunds/${prior.refundId}/proposals`, plan, plan.idempotencyKey); expect(created.status).toBe(201);
      expect(created.headers.get("X-Idempotency-Key")).toBe(plan.idempotencyKey); const record = await created.json(), decision = review();
      expect((await post(`proposals/${record.id}/review`, decision, decision.idempotencyKey)).status).toBe(409);
      expect((await post(`proposals/${record.id}/review`, decision, decision.idempotencyKey, true)).status).toBe(200);
      const replay = await post(`proposals/${record.id}/review`, decision, decision.idempotencyKey, true); expect(replay.headers.get("X-Idempotency-Replayed")).toBe("true");
      expect((await (await fetch(`${endpoint}/proposals/${record.id}`)).json()).status).toBe("approved");
      revoked = true; expect((await post(`proposals/${record.id}/review`, decision, decision.idempotencyKey, true)).status).toBe(403);
      expect(await s.authorize()).toBeTypeOf("string");
    } finally { await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve())); }
  });
});
