// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, type AfterSaleActionInput, type AfterSaleStatus } from "../../server/context/after-sales.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresMerchantCatalogRepository } from "../../server/storage/postgres/merchant-catalog-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { assertOperationAuthority, assertOperationProof, decodeOperationProof, decodeOperationRequest, normalizeOperationCommand, operationFingerprint } from "../../src/app/features/after-sales/operationsContract";

const databaseUrl = process.env.AFTER_SALES_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;
const databaseName = `after_sale_receipt_test_${randomUUID().replaceAll("-", "")}`;
let adminDatabase: ReturnType<typeof createPostgresDatabase>, database: ReturnType<typeof createPostgresDatabase>;
let repository: ReturnType<typeof createPostgresAfterSalesRepository>, service: ReturnType<typeof createAfterSalesService>;
let created = false, finance = true;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-receipt-test",
  email: null, displayName: role, avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [], ...(role === "merchant" ? { authenticatedAt: Math.floor(Date.now() / 1000) } : {}) });
const consumer = principal("consumer"), merchant = principal("merchant"), platform = principal("admin"), outsider = principal("merchant"), otherAdmin = principal("admin");
const storeId = randomUUID(), requestRefund = vi.fn(async () => { throw Error("No real provider requests are allowed in this suite"); });
const action = (name: string): AfterSaleActionInput => ({ action: name, approvedAmount: null, note: "Synthetic action evidence", evidence: {}, logistics: {}, idempotencyKey: randomUUID() });
async function fixture(status: AfterSaleStatus, amount = 100) {
  const orderId = randomUUID(), fulfillmentId = randomUUID(), id = randomUUID();
  await database.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) values($1,$2,$3,'paid','paid',$5,$5,'CNY',$4,repeat('a',64))", [orderId, `OD-${orderId}`, consumer.accountId, randomUUID(), amount]);
  await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1,$2,$3,'Synthetic store','paid',$4)", [fulfillmentId, orderId, storeId, amount]);
  await database.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount) values($1,$2,$3,$4,$5,$6,'refund_only',$7,'test','Synthetic receipt request',$8,$8)", [id, `AS-${id}`, orderId, fulfillmentId, consumer.accountId, storeId, status, amount]);
  await database.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,$4,$5,'CNY','succeeded')", [randomUUID(), orderId, `pi_synthetic_${orderId}`, amount, Math.round(amount * 100)]);
  return id;
}
async function facts(id: string) {
  return (await database.query("select status,version::int,(select count(*)::int from after_sale_events where request_id=$1) events,(select count(*)::int from after_sale_idempotency where response_id=$1) receipts,(select count(*)::int from payment_refund_commands where after_sale_id=$1) commands from after_sale_requests where id=$1", [id])).rows[0];
}

suite.sequential("minimal after-sale action authority receipts in PostgreSQL", () => {
  beforeAll(async () => {
    const connection = new URL(databaseUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Receipt tests require loopback PostgreSQL");
    adminDatabase = createPostgresDatabase({ connectionString: connection.toString() });
    await adminDatabase.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    repository = createPostgresAfterSalesRepository(database);
    service = createAfterSalesService(repository, { provider: "stripe", configured: true, requestRefund, verifyWebhook: () => ({ ignored: true }) }, {
      access: async userId => ({ userId, roles: finance ? ["finance_operator"] : [], permissions: finance ? ["platform.finance.manage"] : [], source: "postgres" }),
    });
    for (const actor of [consumer, merchant, platform, outsider, otherAdmin]) await repository.ensurePrincipal(actor);
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `test-${storeId}`]);
  }, 90_000);
  afterAll(async () => {
    await database?.close();
    if (adminDatabase) { try { if (created) await adminDatabase.query(`drop database ${databaseName}`); } finally { await adminDatabase.close(); } }
  });

  it("proves the exact merchant action after a lost response and later platform progress without any extra write", async () => {
    // Amount > 2000 routes merchant accept to pending_platform under Route A (Rule 1), enabling subsequent platform approve verification.
    const id = await fixture("pending_merchant", 2500), body = action("accept"), original = decodeOperationRequest(await service.get(merchant, "merchant", id), id);
    const command = normalizeOperationCommand("merchant", original, { action: "accept", note: body.note, approvedAmount: "", carrier: "", trackingNo: "" });
    const fingerprint = await operationFingerprint("merchant", id, command, body.idempotencyKey);
    expect(fingerprint).toBe(afterSaleFingerprint({ id, requested: "merchant", ...body }));
    const mutation = await service.transition(merchant, "merchant", id, body, body.idempotencyKey), receipt = decodeOperationRequest(mutation.item, id);
    const proof = decodeOperationProof(await service.getActionReceipt(merchant, "merchant", id, body.idempotencyKey));
    expect(proof).toEqual({ idempotency_key: body.idempotencyKey, request_id: id, request_fingerprint: afterSaleFingerprint({ id, requested: "merchant", ...body }), kind: "transition", created_at: expect.any(String) });
    expect(() => assertOperationProof(proof, id, body.idempotencyKey, fingerprint, command)).not.toThrow();
    expect(() => assertOperationAuthority(original, null, proof, original)).toThrow();
    expect(await service.getActionReceipt(merchant, "merchant", id.toUpperCase(), body.idempotencyKey.toUpperCase())).toEqual(proof);
    const approve = action("approve"); await service.transition(platform, "platform", id, approve, approve.idempotencyKey);
    const before = await facts(id);
    expect(await service.getActionReceipt(merchant, "merchant", id, body.idempotencyKey)).toEqual(proof);
    const detail = decodeOperationRequest(await service.get(merchant, "merchant", id), id);
    expect(() => assertOperationAuthority(original, null, proof, detail)).not.toThrow();
    expect(() => assertOperationAuthority(original, receipt, proof, detail)).not.toThrow();
    expect(detail.status).toBe("approved_pending_refund"); expect(Number(detail.version)).toBeGreaterThan(Number(original.version));
    expect(new Date(String(detail.updated_at)).getTime()).toBeGreaterThanOrEqual(new Date(proof.created_at).getTime());
    expect(await facts(id)).toEqual(before);
    const changed = { ...body, note: "Another payload" };
    await expect(service.transition(merchant, "merchant", id, changed, body.idempotencyKey)).rejects.toMatchObject({ code: "AFTER_SALE_IDEMPOTENCY_CONFLICT" });
  });
  it("denies wrong actor, wrong request, and wrong role", async () => {
    const id = await fixture("pending_merchant"), otherId = await fixture("pending_merchant"), body = action("accept");
    await service.transition(merchant, "merchant", id, body, body.idempotencyKey);
    for (const [actor, role, target] of [[outsider, "merchant", id], [merchant, "merchant", otherId], [{ ...merchant, role: "admin", assuranceLevel: "aal2" }, "platform", id]] as const) {
      await expect(service.getActionReceipt(actor, role, target, body.idempotencyKey)).rejects.toMatchObject({ code: "AFTER_SALE_ACTION_RECEIPT_NOT_FOUND" });
    }
  });
  it("does not treat create, message, or orphaned action receipts as transition evidence", async () => {
    const id = await fixture("pending_merchant"), message = { body: "Synthetic message", audience: "participants", attachments: [], idempotencyKey: randomUUID() };
    await service.createMessage(merchant, "merchant", id, message, message.idempotencyKey);
    await expect(service.getActionReceipt(merchant, "merchant", id, message.idempotencyKey)).rejects.toMatchObject({ code: "AFTER_SALE_ACTION_RECEIPT_NOT_FOUND" });
    for (const scope of ["action", "create"]) {
      const key = randomUUID();
      await database.query("insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1,$2,$3,repeat('b',64),$4)", [merchant.accountId, `${scope}:${id}`, key, id]);
      expect(await repository.getActionReceipt(merchant.accountId, "merchant", id, key)).toBeNull();
    }
  });
  it("binds ordinary action scope, actor role, and source event to the same request", async () => {
    const id = await fixture("pending_merchant"), otherId = await fixture("pending_merchant");
    for (const mismatch of ["role", "request", "source", "scope"]) {
      const key = randomUUID();
      await database.query("insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1,$2,$3,repeat('c',64),$4)", [merchant.accountId, `action:${mismatch === "scope" ? otherId : id}`, key, id]);
      await database.query("insert into after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,source_event_key) values($1,$2,$3,'accept','pending_merchant','pending_platform',$4)",
        [mismatch === "request" ? otherId : id, merchant.accountId, mismatch === "role" ? "platform" : "merchant", `after-sale:action:${merchant.accountId}:${mismatch === "source" ? randomUUID() : key}`]);
      expect(await repository.getActionReceipt(merchant.accountId, "merchant", id, key)).toBeNull();
    }
  });
  it("requires a complete durable refund command plus current finance grants on every read", async () => {
    const id = await fixture("approved_pending_refund"), body = action("prepare_refund");
    const original = decodeOperationRequest(await service.get(platform, "platform", id), id);
    const command = normalizeOperationCommand("platform", original, { action: "prepare_refund", note: body.note, approvedAmount: "", carrier: "", trackingNo: "" });
    const fingerprint = await operationFingerprint("platform", id, command, body.idempotencyKey);
    const mutation = await service.transition(platform, "platform", id, body, body.idempotencyKey), receipt = decodeOperationRequest(mutation.item, id);
    const before = await facts(id), proof = decodeOperationProof(await service.getActionReceipt(platform, "platform", id, body.idempotencyKey));
    expect(() => assertOperationProof(proof, id, body.idempotencyKey, fingerprint, command)).not.toThrow();
    const authority = decodeOperationRequest(await service.get(platform, "platform", id), id);
    expect(() => assertOperationAuthority(original, receipt, proof, authority)).not.toThrow();
    expect(proof).toEqual({ idempotency_key: body.idempotencyKey, request_id: id, request_fingerprint: afterSaleFingerprint({ id, requested: "platform", ...body }), kind: "refund_command", created_at: expect.any(String) });
    expect(Object.keys(proof).sort()).toEqual(["created_at", "idempotency_key", "kind", "request_fingerprint", "request_id"]);
    await expect(service.getActionReceipt(otherAdmin, "platform", id, body.idempotencyKey)).rejects.toMatchObject({ code: "AFTER_SALE_ACTION_RECEIPT_NOT_FOUND" });
    finance = false;
    try { await expect(service.getActionReceipt(platform, "platform", id, body.idempotencyKey)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" }); }
    finally { finance = true; }
    expect(await facts(id)).toEqual(before); expect(requestRefund).not.toHaveBeenCalled();
  });
  it("rejects refund-like event receipts without the command instead of misclassifying them as ordinary actions", async () => {
    const id = await fixture("approved_pending_refund"), key = randomUUID();
    await database.query("insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1,$2,$3,repeat('d',64),$4)", [platform.accountId, `action:${id}`, key, id]);
    await database.query("insert into after_sale_events(request_id,actor_id,actor_role,action,from_status,to_status,source_event_key) values($1,$2,'platform','prepare_refund','approved_pending_refund','refund_processing',$3)", [id, platform.accountId, `after-sale:action:${platform.accountId}:${key}`]);
    expect(await repository.getActionReceipt(platform.accountId, "platform", id, key)).toBeNull();
  });
  it("withdraws old merchant receipts after audited store suspension", async () => {
    const id = await fixture("pending_merchant"), body = action("accept"), key = randomUUID();
    await service.transition(merchant, "merchant", id, body, body.idempotencyKey);
    expect(await service.getActionReceipt(merchant, "merchant", id, body.idempotencyKey)).toMatchObject({ kind: "transition" });
    await createPostgresMerchantCatalogRepository(database).transitionStore({ actorId: platform.accountId, storeId, decision: "disable",
      reason: "Synthetic audited suspension", idempotencyKey: key, sourceEventKey: `store-governance:${platform.accountId}:${key}` });
    await expect(service.getActionReceipt(merchant, "merchant", id, body.idempotencyKey)).rejects.toMatchObject({ code: "AFTER_SALE_ACTION_RECEIPT_NOT_FOUND" });
    expect((await database.query("select count(*)::int n from store_governance_events where store_id=$1 and action='disable'", [storeId])).rows[0]).toEqual({ n: 1 });
  });
});
