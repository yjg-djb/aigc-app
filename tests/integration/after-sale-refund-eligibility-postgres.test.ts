// @vitest-environment node
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, type AfterSaleType } from "../../server/context/after-sales.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { installAfterSaleStagedEvidenceSchema } from "../../server/storage/postgres/after-sale-staged-evidence-schema.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { bindRefundInventoryAuthority, insertRefundInventoryAuthorityItems } from "../../server/storage/postgres/refund-inventory-effects.ts";
import type { QueryExecutor } from "../../server/core/database.ts";
import { createAfterSalesRoutes } from "../../server/api/routes/after-sales-routes.ts";
import { createAfterSaleClient } from "../../clients/after-sales/client.ts";
import { createAfterSaleApplicationController } from "../../clients/after-sales/controller.ts";

const url = process.env.AFTER_SALES_TEST_DATABASE_URL, suite = url ? describe : describe.skip;
const databaseName = `after_sale_eligibility_${randomUUID().replaceAll("-", "")}`;
let root: ReturnType<typeof createPostgresDatabase>, db: ReturnType<typeof createPostgresDatabase>, created = false;
let sales: ReturnType<typeof createPostgresAfterSalesRepository>, service: ReturnType<typeof createAfterSalesService>;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-eligibility",
  email: null, displayName: "Synthetic", avatarUrl: null, role, assuranceLevel: "aal1", authenticationMethods: [] });
const buyer = principal("consumer"), otherBuyer = principal("consumer"), merchant = principal("merchant"), otherMerchant = principal("merchant");
const storeId = randomUUID(), otherStoreId = randomUUID();
interface Scope { orderId: string; fulfillmentId: string; otherFulfillmentId: string; paymentId: string }
const input = (fulfillmentId: string, requestType: AfterSaleType = "refund_only") => ({ fulfillmentId, requestType, reasonCode: "quality", reason: "Synthetic quality evidence", evidence: {}, idempotencyKey: randomUUID() });
const create = (s: Scope, type: AfterSaleType = "refund_only") => { const body = input(s.fulfillmentId, type); return sales.create(buyer.accountId, body, afterSaleFingerprint(body)); };

async function fixture(customized = false, subtotal = 50): Promise<Scope> {
  const orderId = randomUUID(), fulfillmentId = randomUUID(), otherFulfillmentId = randomUUID(), paymentId = randomUUID();
  await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint,metadata)
    values($1,$2,$3,'paid','paid',100,100,'CNY',$4,repeat('a',64),$5::jsonb)`,
  [orderId, `OD-${orderId}`, buyer.accountId, randomUUID(), JSON.stringify(customized ? { designer_assembly_version: 1 } : {})]);
  for (const [id, store, amount] of [[fulfillmentId, storeId, subtotal], [otherFulfillmentId, otherStoreId, 100 - subtotal]]) {
    await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','paid',$4)", [id, orderId, store, amount]);
    await db.query(`insert into order_items(order_id,fulfillment_id,store_id,product_name,unit_price,quantity,line_total,price_version,customization)
      values($1,$2,$3,'Synthetic item',$4,1,$4,$5,$6::jsonb)`, [orderId, id, store, amount, randomUUID(), JSON.stringify(customized ? { designer_purchase: { designVersionId: randomUUID(), quoteVersion: "synthetic" } } : {})]);
  }
  await db.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,100,10000,'CNY','succeeded')", [paymentId, orderId, `synthetic-${paymentId}`]);
  return { orderId, fulfillmentId, otherFulfillmentId, paymentId };
}

// Historical facts use closed tickets so availability cannot be inferred solely from ticket status.
async function refund(s: Scope, amount: number, status = "succeeded", tx: QueryExecutor = db) {
  const id = randomUUID(), refundId = randomUUID();
  const authority = await bindRefundInventoryAuthority(tx, { id, fulfillment_id: s.fulfillmentId, order_id: s.orderId, request_type: "refund_only" }, amount);
  await tx.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount)
    select $1,$2,$3,$4,$5,store_id,'refund_only','resolved','synthetic','Synthetic historical refund',$6 from order_fulfillments where id=$4`,
  [id, `AS-${id}`, s.orderId, s.fulfillmentId, buyer.accountId, amount]);
  await tx.query(`insert into payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,
    inventory_action,inventory_scope_kind,inventory_scope_amount,inventory_expected_item_count,inventory_decision_reason,fulfillment_refund_complete,inventory_scope_fingerprint)
    values($1,$2,$3,$4,$5,'stripe',$6,'CNY',$7,$8,$9,$10,$11,$12,$13,$14)`,
  [refundId, `RF-${refundId}`, id, s.orderId, s.paymentId, amount, status, authority.action, authority.scopeKind, authority.scopeAmount,
    authority.expectedItemCount, authority.reason, authority.fulfillmentRefundComplete, authority.fingerprint]);
  await insertRefundInventoryAuthorityItems(tx, refundId, authority);
  return refundId;
}
async function facts(s: Scope) {
  return (await db.query(`select
    (select count(*)::int from after_sale_requests where order_id=$1) requests,
    (select count(*)::int from after_sale_events where request_id in(select id from after_sale_requests where order_id=$1)) events,
    (select count(*)::int from after_sale_idempotency where response_id in(select id from after_sale_requests where order_id=$1)) receipts,
    (select count(*)::int from commerce_outbox where aggregate_id in(select id from after_sale_requests where order_id=$1)) notifications`, [s.orderId])).rows[0];
}

// Real loopback HTTP, routes, service, and isolated PostgreSQL; authentication uses synthetic principals.
async function withClient(s: Scope, options: { actor?: IdentityPrincipal; loseReceipt?: boolean; afterEligibility?: () => Promise<void> },
  run: (controller: ReturnType<typeof createAfterSaleApplicationController>, calls: { path: string; method: string; key: string | null }[]) => Promise<void>) {
  const route = createAfterSalesRoutes({ service, authenticate: async () => options.actor ?? buyer,
    readJsonBody: async req => { const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk)); return JSON.parse(Buffer.concat(chunks).toString("utf8")); },
    send: (res, status, body) => { res.statusCode = status; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(body)); },
  });
  const http = createServer(async (req, res) => {
    try { if (!await route({ req, res, url: new URL(req.url ?? "/", "http://127.0.0.1") })) { res.statusCode = 404; res.end(); } }
    catch (cause) {
      const error = cause as { statusCode?: number; code?: string; message?: string };
      res.statusCode = error.statusCode ?? 500; res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify({ code: error.code, message: error.message }));
    }
  });
  await new Promise<void>((resolve, reject) => { http.once("error", reject); http.listen(0, "127.0.0.1", resolve); });
  try {
    const address = http.address(); if (!address || typeof address === "string") throw Error("Missing loopback port");
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const calls: { path: string; method: string; key: string | null }[] = []; let loseReceipt = options.loseReceipt;
    async function request(path: string, body?: Readonly<Record<string, unknown>>, key?: string) {
      const method = body ? "POST" : "GET"; calls.push({ path, method, key: key ?? null });
      const response = await fetch(`${baseUrl}${path}`, {
        method, headers: { "Content-Type": "application/json", ...(key ? { "Idempotency-Key": key } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const data: unknown = await response.json();
      if (!response.ok) throw Object.assign(Error("Synthetic HTTP rejection"), data, { status: response.status });
      if (body && loseReceipt) { loseReceipt = false; throw new TypeError("Receipt lost after server commit"); }
      if (path.endsWith("refund-eligibility")) { expect(response.headers.get("Cache-Control")).toBe("no-store"); await options.afterEligibility?.(); }
      return { data, status: response.status, idempotencyKey: response.headers.get("X-Idempotency-Key"),
        idempotencyReplayed: response.headers.get("X-Idempotency-Replayed") === "true" ? true : response.headers.get("X-Idempotency-Replayed") === "false" ? false : null };
    }
    const client = createAfterSaleClient({ read: async path => (await request(path)).data, write: request }, s.orderId, () => true);
    await run(createAfterSaleApplicationController(client, { isCurrent: () => true, createKey: randomUUID }), calls);
  } finally { await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve())); }
}

suite.sequential("consumer refund eligibility and authoritative application amount", () => {
  beforeAll(async () => {
    const connection = new URL(url!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Eligibility tests require loopback PostgreSQL");
    root = createPostgresDatabase({ connectionString: connection.toString() }); await root.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; db = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(db, postgresSchemaMigrations); await installAfterSaleStagedEvidenceSchema(db); sales = createPostgresAfterSalesRepository(db);
    service = createAfterSalesService(sales, { provider: "stripe", configured: false, requestRefund: async () => { throw Error("No provider calls allowed"); }, verifyWebhook: () => { throw Error("No provider calls allowed"); } });
    for (const actor of [buyer, otherBuyer, merchant, otherMerchant]) await sales.ensurePrincipal(actor);
    for (const [id, owner] of [[storeId, merchant.accountId], [otherStoreId, otherMerchant.accountId]]) await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [id, owner, `store-${id}`]);
  }, 90_000);
  afterAll(async () => { await db?.close(); if (root) { try { if (created) await root.query(`drop database ${databaseName}`); } finally { await root.close(); } } });

  it.each([false, true])("creates an application for only the remaining amount (customized=%s)", async customized => {
    const s = await fixture(customized); await refund(s, 40);
    expect((await create(s)).item.requested_amount).toBe(10);
  });
  it("reads a coherent amount snapshot without creating business facts or exposing payment identities", async () => {
    const s = await fixture(); await refund(s, 30); await refund(s, 5, "processing"); const before = await facts(s);
    const read = await service.refundEligibility(buyer, s.fulfillmentId);
    expect(read).toEqual({ fulfillment_id: s.fulfillmentId, order_id: s.orderId, currency: "CNY", eligible: true, reason: null,
      available_amount: 15, refunded_amount: 30, pending_refund_amount: 5, active_request_id: null, as_of: expect.any(String) });
    expect(Number.isFinite(Date.parse(read.as_of))).toBe(true); expect(await facts(s)).toEqual(before);
  });
  const stageProof = async (fulfillmentId: string) => {
    const jpeg = Uint8Array.from([255, 216, 255, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 255, 217]);
    const key = randomUUID();
    return (await sales.stageEvidence!(buyer.accountId, fulfillmentId, { idempotencyKey: key, fileName: "proof.jpg", contentType: "image/jpeg", byteLength: jpeg.byteLength, sha256: "1".repeat(64), bytes: jpeg }, afterSaleFingerprint({ fulfillmentId, key }))).item.id;
  };
  it.each(["cancel_refund", "refund_only", "return_refund"] as const)("ignores caller-supplied amount and currency for %s", async type => {
    const s = await fixture(); await refund(s, 40);
    let stagedEvidenceIds: string[] = [];
    if (type === "return_refund") {
      await db.query("update order_fulfillments set status='shipped' where id=$1", [s.fulfillmentId]);
      stagedEvidenceIds = [await stageProof(s.fulfillmentId)];
    }
    const body = { ...input(s.fulfillmentId, type), ...(stagedEvidenceIds.length > 0 ? { stagedEvidenceIds } : {}), requested_amount: 900, approved_amount: 900, currency: "USD" };
    const result = await service.create(buyer, body, body.idempotencyKey);
    expect(result.item).toMatchObject({ requested_amount: 10, approved_amount: type === "cancel_refund" ? 10 : null });
    if (type === "cancel_refund") expect(result.item.status).toBe("approved_pending_refund");
  });
  it.each(["pending", "processing", "succeeded", "failed"])("uses persisted %s refund facts", async status => {
    const s = await fixture(); await refund(s, 40, status);
    expect((await sales.refundEligibility(buyer.accountId, s.fulfillmentId))?.available_amount).toBe(status === "failed" ? 50 : 10);
  });
  it("returns the original application on replay even when later refund facts consume the balance", async () => {
    const s = await fixture(), body = input(s.fulfillmentId), fingerprint = afterSaleFingerprint(body), first = await sales.create(buyer.accountId, body, fingerprint);
    await db.query("update after_sale_requests set status='withdrawn' where id=$1", [first.item.id]); await refund(s, 50);
    expect(await sales.create(buyer.accountId, body, fingerprint)).toMatchObject({ replayed: true, item: { id: first.item.id, requested_amount: 50 } });
  });
  it("rejects a second intent with a stable conflict and no partial writes", async () => {
    const s = await fixture(), first = await create(s), before = await facts(s);
    expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "AFTER_SALE_ALREADY_ACTIVE", active_request_id: first.item.id });
    await expect(create(s)).rejects.toMatchObject({ statusCode: 409, code: "AFTER_SALE_ALREADY_ACTIVE" }); expect(await facts(s)).toEqual(before);
  });
  it("rechecks on create when a previous read has become stale", async () => {
    const s = await fixture(); expect((await sales.refundEligibility(buyer.accountId, s.fulfillmentId))?.available_amount).toBe(50);
    await refund(s, 45); expect((await create(s)).item.requested_amount).toBe(5);
  });
  it("blocks exhausted refund applications but preserves exchange and reship requests", async () => {
    for (const type of ["refund_only", "exchange", "reship"] as const) {
      const s = await fixture(); await refund(s, 50);
      if (type !== "refund_only") await db.query("update order_fulfillments set status='shipped' where id=$1", [s.fulfillmentId]);
      const before = await facts(s);
      expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "AFTER_SALE_NO_REFUNDABLE_AMOUNT", available_amount: 0 });
      if (type === "refund_only") { await expect(create(s, type)).rejects.toMatchObject({ code: "AFTER_SALE_NO_REFUNDABLE_AMOUNT" }); expect(await facts(s)).toEqual(before); }
      else {
        const body = { ...input(s.fulfillmentId, type), stagedEvidenceIds: [await stageProof(s.fulfillmentId)] };
        expect((await sales.create(buyer.accountId, body, afterSaleFingerprint(body))).item.request_type).toBe(type);
      }
    }
  });
  it.each(["missing", "pending", "failed"])("does not trust paid fulfillment status without a successful payment (%s)", async status => {
    const s = await fixture(); if (status === "missing") await db.query("delete from payments where id=$1", [s.paymentId]); else await db.query("update payments set status=$2 where id=$1", [s.paymentId, status]);
    const before = await facts(s);
    expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "PAYMENT_SOURCE_NOT_FOUND", available_amount: null });
    await expect(create(s)).rejects.toMatchObject({ code: "PAYMENT_SOURCE_NOT_FOUND" }); expect(await facts(s)).toEqual(before);
  });
  it("requires review of multiple successful payments instead of summing ambiguous money", async () => {
    const s = await fixture(); await db.query("insert into payments(order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,'stripe',$2,100,10000,'CNY','succeeded')", [s.orderId, `synthetic-${randomUUID()}`]);
    expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "REFUND_PAYMENT_AMBIGUOUS", available_amount: null });
    await expect(create(s)).rejects.toMatchObject({ code: "REFUND_PAYMENT_AMBIGUOUS" });
  });
  it.each(["payment", "refund"])("rejects inconsistent %s currency", async target => {
    const s = await fixture();
    if (target === "payment") await db.query("update payments set currency='USD' where id=$1", [s.paymentId]);
    else { const id = await refund(s, 1); await db.query("update payment_refunds set currency='USD' where id=$1", [id]); }
    expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "REFUND_FULFILLMENT_BINDING_CONFLICT", available_amount: null });
    await expect(create(s)).rejects.toMatchObject({ code: "REFUND_FULFILLMENT_BINDING_CONFLICT" });
  });
  it("does not expose another account's eligibility or active request", async () => {
    const s = await fixture(); await create(s);
    expect(await sales.refundEligibility(otherBuyer.accountId, s.fulfillmentId)).toBeNull();
    await expect(service.refundEligibility(otherBuyer, s.fulfillmentId)).rejects.toMatchObject({ statusCode: 404, code: "AFTER_SALE_NOT_FOUND" });
    await expect(service.refundEligibility(buyer, randomUUID())).rejects.toMatchObject({ statusCode: 404, code: "AFTER_SALE_NOT_FOUND" });
    const body = input(s.fulfillmentId); await expect(sales.create(otherBuyer.accountId, body, afterSaleFingerprint(body))).rejects.toMatchObject({ statusCode: 404 });
  });
  it.each(["pending_payment", "cancelled", "refunded"])("rejects fulfillment state %s", async status => {
    const s = await fixture(); await db.query("update order_fulfillments set status=$2 where id=$1", [s.fulfillmentId, status]);
    expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "AFTER_SALE_INELIGIBLE" });
    await expect(create(s)).rejects.toMatchObject({ code: "AFTER_SALE_INELIGIBLE" });
  });
  it.each(["unpaid", "refunded"])("does not trust a paid fulfillment when the order payment status is %s", async status => {
    const s = await fixture(); await db.query("update orders set payment_status=$2 where id=$1", [s.orderId, status]);
    await expect(create(s)).rejects.toMatchObject({ code: "AFTER_SALE_INELIGIBLE" });
  });
  it("does not reopen a fully refunded payment when refund detail is incomplete", async () => {
    const s = await fixture(); await db.query("update payments set status='refunded' where id=$1", [s.paymentId]);
    expect(await sales.refundEligibility(buyer.accountId, s.fulfillmentId)).toMatchObject({ eligible: false, reason: "AFTER_SALE_NO_REFUNDABLE_AMOUNT", available_amount: 0 });
    await expect(create(s)).rejects.toMatchObject({ code: "AFTER_SALE_NO_REFUNDABLE_AMOUNT" });
  });
  it("isolates store balances while also capping by the real payment remainder", async () => {
    const s = await fixture(); await refund({ ...s, fulfillmentId: s.otherFulfillmentId }, 45);
    expect((await sales.refundEligibility(buyer.accountId, s.fulfillmentId))?.available_amount).toBe(50);
    await db.query("update payments set amount=60,amount_minor=6000 where id=$1", [s.paymentId]);
    expect((await create(s)).item.requested_amount).toBe(15);
  });
  it("subtracts exact decimal amounts in PostgreSQL", async () => {
    const s = await fixture(false, 0.3); await refund(s, 0.1);
    expect((await create(s)).item.requested_amount).toBe(0.2);
  });
  it("serializes simultaneous applications with distinct intent keys", async () => {
    const s = await fixture(), outcomes = await Promise.allSettled([create(s), create(s)]);
    expect(outcomes.filter(result => result.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find(result => result.status === "rejected")).toMatchObject({ reason: { code: "AFTER_SALE_ALREADY_ACTIVE" } });
    expect(await facts(s)).toEqual({ requests: 1, events: 1, receipts: 1, notifications: 1 });
  });

  it("typed client reads remaining money, creates once, and confirms the exact persisted request over HTTP", async () => {
    const s = await fixture(true); await refund(s, 30); await refund(s, 5, "processing"); const before = await facts(s);
    await withClient(s, {}, async (controller, calls) => {
      expect(await controller.readEligibility(s.fulfillmentId)).toMatchObject({ available_amount: 15, eligible: true });
      expect(await facts(s)).toEqual(before);
      const result = await controller.submit(input(s.fulfillmentId));
      expect(result).toMatchObject({ requested_amount: 15, order_id: s.orderId, fulfillment_id: s.fulfillmentId });
      expect(calls.map(call => call.method)).toEqual(["GET", "GET", "POST", "GET"]);
      expect(calls.at(-1)?.path).toBe(`/api/after-sales/${result.id}`);
      expect(await facts(s)).toEqual({ requests: 3, events: 1, receipts: 1, notifications: 1 });
    });
  });
  it("explicitly replays a lost committed receipt despite the now-active application, without duplicating facts", async () => {
    const s = await fixture(), body = input(s.fulfillmentId);
    await withClient(s, { loseReceipt: true }, async (controller, calls) => {
      await expect(controller.submit(body)).rejects.toThrow("Receipt lost");
      expect(await facts(s)).toEqual({ requests: 1, events: 1, receipts: 1, notifications: 1 });
      expect(await service.refundEligibility(buyer, s.fulfillmentId)).toMatchObject({ reason: "AFTER_SALE_ALREADY_ACTIVE" });
      const before = await facts(s); const result = await controller.submit(body);
      expect(result.requested_amount).toBe(50); expect(await facts(s)).toEqual(before);
      const writes = calls.filter(call => call.method === "POST"); expect(writes).toHaveLength(2); expect(writes[0]?.key).toBe(writes[1]?.key);
      expect(calls.filter(call => call.path.endsWith("refund-eligibility"))).toHaveLength(1);
    });
  });
  it("uses the server's new amount when persisted refunds change between preflight and POST", async () => {
    const s = await fixture();
    await withClient(s, { afterEligibility: () => refund(s, 45).then(() => undefined) }, async controller => {
      expect(await controller.submit(input(s.fulfillmentId))).toMatchObject({ requested_amount: 5 });
    });
  });
  it("stops at the server eligibility conflict without attempting another write", async () => {
    const s = await fixture(); await create(s); const before = await facts(s);
    await withClient(s, {}, async (controller, calls) => {
      await expect(controller.submit(input(s.fulfillmentId))).rejects.toMatchObject({ code: "AFTER_SALE_ALREADY_ACTIVE" });
      expect(calls.map(call => call.method)).toEqual(["GET"]); expect(await facts(s)).toEqual(before);
    });
  });
  it("another account cannot read eligibility or create through the typed client", async () => {
    const s = await fixture(), before = await facts(s);
    await withClient(s, { actor: otherBuyer }, async (controller, calls) => {
      await expect(controller.submit(input(s.fulfillmentId))).rejects.toMatchObject({ status: 404, code: "AFTER_SALE_NOT_FOUND" });
      expect(calls.map(call => call.method)).toEqual(["GET"]); expect(await facts(s)).toEqual(before);
    });
  });
});
