// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, type AfterSaleActionInput, type AfterSaleStatus, type RefundGateway } from "../../server/context/after-sales.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl = process.env.AFTER_SALES_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const databaseName = `after_sale_amount_test_${randomUUID().replaceAll("-", "")}`;
let adminDatabase: ReturnType<typeof createPostgresDatabase>, database: ReturnType<typeof createPostgresDatabase>;
let repository: ReturnType<typeof createPostgresAfterSalesRepository>, service: ReturnType<typeof createAfterSalesService>;
let created = false;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-test", email: null, displayName: role, avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [], ...(role === "merchant" ? { authenticatedAt: Math.floor(Date.now() / 1000) } : {}) });
const consumer = principal("consumer"), merchant = principal("merchant"), platform = principal("admin"), storeId = randomUUID();
const gateway: RefundGateway = { provider: "stripe", configured: false, async requestRefund() { throw Error("No real refund requests are allowed in this suite"); }, verifyWebhook() { throw Error("No provider events are used in this suite"); } };
const input = (action: string, approvedAmount: number | null = null): AfterSaleActionInput => ({ action, approvedAmount, note: "Synthetic reviewed evidence", evidence: {}, logistics: { carrier: "Synthetic", trackingNo: "SYNTHETIC-123" }, idempotencyKey: randomUUID() });
async function fixture(status: AfterSaleStatus, approvedAmount: number | null = 40.25) {
  const orderId = randomUUID(), fulfillmentId = randomUUID(), id = randomUUID();
  await database.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) values($1,$2,$3,'paid','paid',100,100,'CNY',$4,repeat('a',64))", [orderId, `OD-${orderId}`, consumer.accountId, randomUUID()]);
  await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','paid',100)", [fulfillmentId, orderId, storeId]);
  await database.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount) values($1,$2,$3,$4,$5,$6,'return_refund',$7,'test','Synthetic refund request',100,$8)", [id, `AS-${id}`, orderId, fulfillmentId, consumer.accountId, storeId, status, approvedAmount]);
  return id;
}
async function facts(id: string) {
  return (await database.query("select status,approved_amount::text,version::int as version,(select count(*)::int from after_sale_events where request_id=$1) as events,(select count(*)::int from after_sale_idempotency where response_id=$1) as receipts from after_sale_requests where id=$1", [id])).rows[0];
}

suite.sequential("approved after-sale amount authority in PostgreSQL", () => {
  beforeAll(async () => {
    const connection = new URL(databaseUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Amount authority tests require loopback PostgreSQL");
    adminDatabase = createPostgresDatabase({ connectionString: connection.toString() });
    await adminDatabase.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    repository = createPostgresAfterSalesRepository(database); service = createAfterSalesService(repository, gateway);
    for (const actor of [consumer, merchant, platform]) await repository.ensurePrincipal(actor);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `test-${storeId}`]);
  }, 90_000);
  afterAll(async () => {
    await database?.close();
    if (adminDatabase) { try { if (created) await adminDatabase.query(`drop database ${databaseName}`); } finally { await adminDatabase.close(); } }
  });

  it.each([
    { actor: consumer, role: "consumer" as const, status: "awaiting_consumer_return" as const, action: "submit_return" },
    { actor: merchant, role: "merchant" as const, status: "inspecting_return" as const, action: "approve_inspection" },
    { actor: platform, role: "platform" as const, status: "pending_platform" as const, action: "reject" },
  ])("rejects amount replacement by $role/$action without changing facts", async ({ actor, role, status, action }) => {
    const id = await fixture(status), before = await facts(id), body = input(action, 100);
    await expect(service.transition(actor, role, id, body, body.idempotencyKey)).rejects.toMatchObject({ statusCode: 403, code: "AFTER_SALE_APPROVED_AMOUNT_FORBIDDEN" });
    expect(await facts(id)).toEqual(before);
    const allowed = input(action);
    await service.transition(actor, role, id, allowed, allowed.idempotencyKey);
    expect((await repository.get(consumer.accountId, "consumer", id))?.approved_amount).toBe(40.25);
  });

  it("refuses a store's money decision when its password was entered more than 10 minutes ago, without changing facts", async () => {
    const id = await fixture("inspecting_return"), before = await facts(id), stale = { ...merchant, authenticatedAt: Math.floor(Date.now() / 1000) - 601 }, body = input("approve_inspection");
    await expect(service.transition(stale, "merchant", id, body, body.idempotencyKey)).rejects.toMatchObject({ statusCode: 403, code: "STORE_RECENT_AUTH_REQUIRED" });
    expect(await facts(id)).toEqual(before);
  });

  it("also rejects a direct repository caller changing approval during a consumer action", async () => {
    const id = await fixture("awaiting_consumer_return"), before = await facts(id), body = input("submit_return", 99);
    await expect(repository.transition(consumer.accountId, "consumer", id, body, afterSaleFingerprint(body))).rejects.toMatchObject({ code: "AFTER_SALE_APPROVED_AMOUNT_FORBIDDEN" });
    expect(await facts(id)).toEqual(before);
  });

  it.each(["prepare_refund", "retry_refund"])("refuses a supplied replacement amount on %s at both service and repository", async action => {
    const id = await fixture(action === "prepare_refund" ? "approved_pending_refund" : "refund_failed"), before = await facts(id), body = input(action, 100);
    await expect(service.transition(platform, "platform", id, body, body.idempotencyKey)).rejects.toMatchObject({ code: "AFTER_SALE_APPROVED_AMOUNT_FORBIDDEN" });
    await expect(repository.prepareRefund(platform.accountId, id, body, afterSaleFingerprint(body))).rejects.toMatchObject({ code: "AFTER_SALE_APPROVED_AMOUNT_FORBIDDEN" });
    expect(await facts(id)).toEqual(before);
  });

  it.each([0, 0.29, 40.25, 100])("preserves explicit platform approval %s and its idempotent replay", async amount => {
    const id = await fixture("pending_platform", null), body = input("approve", amount);
    await service.transition(platform, "platform", id, body, body.idempotencyKey);
    const before = await facts(id);
    await expect(service.transition(platform, "platform", id, body, body.idempotencyKey)).resolves.toMatchObject({ replayed: true, item: { approved_amount: amount, status: "awaiting_consumer_return" } });
    expect(await facts(id)).toEqual(before);
    expect(before).toMatchObject({ version: 2, events: 1, receipts: 1 });
  });

  it.each([1.001, NaN, Infinity, -1, 101])("rejects invalid direct approval %s without state drift", async amount => {
    const id = await fixture("pending_platform", null), before = await facts(id), body = input("approve", amount);
    await expect(repository.transition(platform.accountId, "platform", id, body, afterSaleFingerprint(body))).rejects.toMatchObject({ code: "AFTER_SALE_APPROVED_AMOUNT_INVALID" });
    expect(await facts(id)).toEqual(before);
  });
});
