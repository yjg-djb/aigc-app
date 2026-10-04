// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { afterSaleFingerprint, normalizeRefundInventoryCompensation, normalizeRefundInventoryCompensationAction } from "../../server/context/after-sales.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";
import { assertInventoryAuthority, assertInventoryCreateReceipt, assertInventoryProof, assertInventoryReviewReceipt, decodeInventoryCompensation, decodeInventoryDetail, decodeInventoryProof, inventoryFingerprint, normalizeInventoryCreate, normalizeInventoryReview } from "../../src/app/features/after-sales/inventoryContract";

const databaseUrl = process.env.AFTER_SALES_TEST_DATABASE_URL ?? process.env.TEST_DATABASE_URL, suite = databaseUrl ? describe : describe.skip;
const databaseName = `inventory_recovery_test_${randomUUID().replaceAll("-", "")}`;
let adminDatabase: ReturnType<typeof createPostgresDatabase>, database: ReturnType<typeof createPostgresDatabase>;
let repository: ReturnType<typeof createPostgresAfterSalesRepository>, service: ReturnType<typeof createAfterSalesService>;
let created = false;
const principal = (role: IdentityPrincipal["role"]): IdentityPrincipal => ({ accountId: randomUUID(), subject: randomUUID(), issuer: "synthetic-inventory-recovery", email: null,
  displayName: role, avatarUrl: null, role, assuranceLevel: role === "admin" ? "aal2" : "aal1", authenticationMethods: [] });
const consumer = principal("consumer"), merchant = principal("merchant"), maker = principal("admin"), checker = principal("admin"), auditor = principal("admin"), finance = principal("admin"), revokedMaker = principal("admin");
const storeId = randomUUID(), productId = randomUUID(), variantId = randomUUID(), priceVersion = randomUUID();
const requestRefund = vi.fn(async () => { throw Error("No provider network is permitted in inventory recovery tests"); });
const gateway = { provider: "stripe" as const, configured: false, requestRefund, verifyWebhook: () => ({ ignored: true }) };
async function fixture() {
  const orderId = randomUUID(), fulfillmentId = randomUUID(), paymentId = randomUUID(), requestId = randomUUID(), itemIds = [randomUUID(), randomUUID()];
  await database.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,currency,idempotency_key,checkout_request_fingerprint) values($1,$2,$3,'paid','paid',20,20,'CNY',$4,repeat('a',64))", [orderId, `OD-${orderId}`, consumer.accountId, randomUUID()]);
  await database.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal,completed_at) values($1,$2,$3,'Synthetic store','completed',20,now())", [fulfillmentId, orderId, storeId]);
  for (const id of itemIds) await database.query("insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1,$2,$3,$4,$5,$6,'Synthetic item',$7,10,1,10,$8)", [id, orderId, fulfillmentId, productId, variantId, storeId, `SKU-${id}`, priceVersion]);
  await database.query("insert into payments(id,order_id,provider,provider_payment_id,amount,amount_minor,currency,status) values($1,$2,'stripe',$3,20,2000,'CNY','succeeded')", [paymentId, orderId, `pi_synthetic_${orderId}`]);
  await database.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount,return_received_at,inspected_at,inspection_note) values($1,$2,$3,$4,$5,$6,'return_refund','approved_pending_refund','test','Synthetic stock mismatch',20,20,now(),now(),'Synthetic inspection')", [requestId, `AS-${requestId}`, orderId, fulfillmentId, consumer.accountId, storeId]);
  const input = { action: "prepare_refund", note: "Synthetic immutable authority", evidence: {}, logistics: {}, approvedAmount: null, idempotencyKey: randomUUID() };
  const prepared = await repository.prepareRefund(maker.accountId, requestId, input, afterSaleFingerprint({ id: requestId, requested: "platform", ...input }));
  const refundId = String((prepared.payment_refunds as readonly Record<string, unknown>[])[0]?.id);
  await database.query("update order_items set quantity=quantity+1 where id=$1", [itemIds[0]]);
  await repository.applyProviderResult({ provider: "stripe", providerEventId: `evt_${requestId}`, providerRefundId: `re_${requestId}`, localRefundId: refundId,
    status: "succeeded", failureCode: null, failureMessage: null, amount: 20, currency: "CNY", occurredAt: new Date().toISOString(), payloadHash: "b".repeat(64), verificationMethod: "webhook_signature", signatureVerified: true });
  return { refundId, itemIds };
}
const createBody = (itemIds: readonly string[], key = randomUUID()) => ({ order_item_ids: itemIds, reason: "Independent stock mismatch evidence", idempotency_key: key });
const reviewBody = (action: "approve" | "reject", key = randomUUID()) => ({ action, note: "Independent immutable item review", idempotency_key: key });
async function facts(refundId: string) {
  return (await database.query(`select (select stock::int from product_variants where id=$2) stock,
    (select count(*)::int from refund_inventory_compensations where refund_id=$1) requests,
    (select count(*)::int from refund_inventory_compensation_events e join refund_inventory_compensations c on c.id=e.compensation_id where c.refund_id=$1) events,
    (select count(*)::int from inventory_movements m join refund_inventory_compensations c on m.reference_id=c.id::text where c.refund_id=$1 and m.reference_type='refund_inventory_compensation') movements,
    (select count(*)::int from order_items i join after_sale_requests a on a.fulfillment_id=i.fulfillment_id join payment_refunds r on r.after_sale_id=a.id where r.id=$1 and i.inventory_restored_at is not null) marked`, [refundId, variantId])).rows[0]!;
}

suite.sequential("inventory compensation authorization and recovery in PostgreSQL", () => {
  beforeAll(async () => {
    const connection = new URL(databaseUrl!);
    if (!["localhost", "127.0.0.1", "[::1]"].includes(connection.hostname)) throw Error("Inventory recovery tests require loopback PostgreSQL");
    adminDatabase = createPostgresDatabase({ connectionString: connection.toString() });
    await adminDatabase.query(`create database ${databaseName}`); created = true;
    connection.pathname = `/${databaseName}`; database = createPostgresDatabase({ connectionString: connection.toString() });
    await applyPostgresMigrations(database, postgresSchemaMigrations);
    repository = createPostgresAfterSalesRepository(database);
    const platform = createPostgresPlatformGovernanceRepository(database); service = createAfterSalesService(repository, gateway, platform);
    for (const actor of [consumer, merchant, maker, checker, auditor, finance, revokedMaker]) await repository.ensurePrincipal(actor);
    for (const [actor, role] of [[maker, "order_operator"], [checker, "order_operator"], [auditor, "auditor"], [finance, "finance_operator"], [revokedMaker, "order_operator"]] as const) {
      await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,$2,'active',$1,'Synthetic explicit authorization')", [actor.accountId, role]);
    }
    await database.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1,$2,'Synthetic store',$3,'merchant','active')", [storeId, merchant.accountId, `test-${storeId}`]);
    await database.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status) values($1,$2,$3,'Synthetic inventory product','test',10,$4,'active')", [productId, storeId, `SKU-${productId}`, priceVersion]);
    await database.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1,$2,'Synthetic variant',$3,10,$4,1000)", [variantId, productId, `SKU-${variantId}`, priceVersion]);
  }, 90_000);
  afterAll(async () => { await database?.close(); if (adminDatabase) { try { if (created) await adminDatabase.query(`drop database ${databaseName}`); } finally { await adminDatabase.close(); } } });

  it("recovers the exact create key and canonical selection with immutable event evidence", async () => {
    const f = await fixture(), body = createBody([...f.itemIds].reverse()), before = await facts(f.refundId);
    const original = await decodeInventoryDetail(await service.refundInventoryEffectDetail(maker, f.refundId), f.refundId);
    const command = normalizeInventoryCreate(original, body.order_item_ids, body.reason), fingerprint = await inventoryFingerprint(f.refundId, command, body.idempotency_key);
    const accepted = await decodeInventoryCompensation(await service.createRefundInventoryCompensation(maker, f.refundId, body));
    const proof = decodeInventoryProof(await service.getRefundInventoryCompensationReceipt(maker, f.refundId, body.idempotency_key));
    expect(() => assertInventoryCreateReceipt(original, command, maker.accountId, accepted)).not.toThrow();
    expect(() => assertInventoryProof(proof, f.refundId, body.idempotency_key, fingerprint, "create")).not.toThrow();
    expect(() => assertInventoryAuthority(original, accepted, proof, original)).toThrow();
    expect(proof).toEqual({ refundId: f.refundId, compensationId: accepted.id, eventId: accepted.events[0]!.id, action: "create", idempotencyKey: body.idempotency_key,
      requestFingerprint: afterSaleFingerprint({ refundId: f.refundId, ...normalizeRefundInventoryCompensation(body) }), createdAt: accepted.events[0]!.createdAt });
    expect((await service.createRefundInventoryCompensation(maker, f.refundId, { ...body, order_item_ids: [...body.order_item_ids].reverse() })).id).toBe(accepted.id);
    const detail = await decodeInventoryDetail(await service.refundInventoryEffectDetail(maker, f.refundId), f.refundId), authoritative = detail.inventoryCompensations.find(item => item.id === proof.compensationId);
    expect(() => assertInventoryAuthority(original, accepted, proof, detail)).not.toThrow();
    expect(authoritative).toEqual(accepted); expect(authoritative?.events.some(event => event.id === proof.eventId)).toBe(true);
    expect(await facts(f.refundId)).toEqual({ ...before, requests: 1, events: 1 });
    await expect(service.createRefundInventoryCompensation(maker, f.refundId, { ...body, reason: "Changed original intent must conflict" })).rejects.toMatchObject({ code: "REFUND_INVENTORY_COMPENSATION_IDEMPOTENCY_CONFLICT" });
    for (const [actor, refundId, key] of [[checker, f.refundId, body.idempotency_key], [maker, randomUUID(), body.idempotency_key], [maker, f.refundId, randomUUID()]] as const) {
      await expect(service.getRefundInventoryCompensationReceipt(actor, refundId, key)).rejects.toMatchObject({ code: "REFUND_INVENTORY_COMPENSATION_RECEIPT_NOT_FOUND" });
    }
  });
  it("approves stock exactly once, proves the reviewer key, and preserves the maker's earlier proof", async () => {
    const f = await fixture(), body = createBody(f.itemIds), original = await decodeInventoryDetail(await service.refundInventoryEffectDetail(maker, f.refundId), f.refundId);
    const accepted = await decodeInventoryCompensation(await service.createRefundInventoryCompensation(maker, f.refundId, body));
    const creationProof = decodeInventoryProof(await service.getRefundInventoryCompensationReceipt(maker, f.refundId, body.idempotency_key)), before = await facts(f.refundId), command = reviewBody("approve");
    const priorReview = await decodeInventoryDetail(await service.refundInventoryEffectDetail(checker, f.refundId), f.refundId);
    const normalized = normalizeInventoryReview(priorReview, checker.accountId, accepted.id, command.action, command.note), fingerprint = await inventoryFingerprint(f.refundId, normalized, command.idempotency_key);
    const approved = await decodeInventoryCompensation(await service.transitionRefundInventoryCompensation(checker, accepted.id, command));
    const proof = decodeInventoryProof(await service.getRefundInventoryCompensationReceipt(checker, f.refundId, command.idempotency_key));
    expect(() => assertInventoryReviewReceipt(priorReview, normalized, checker.accountId, approved)).not.toThrow();
    expect(() => assertInventoryProof(proof, f.refundId, command.idempotency_key, fingerprint, "approve")).not.toThrow();
    expect(proof).toEqual({ refundId: f.refundId, compensationId: accepted.id, eventId: approved.events.find(event => event.action === "approve")!.id,
      action: "approve", idempotencyKey: command.idempotency_key, requestFingerprint: afterSaleFingerprint({ id: accepted.id, ...normalizeRefundInventoryCompensationAction(command) }), createdAt: approved.reviewedAt });
    expect(await service.transitionRefundInventoryCompensation(checker, accepted.id, command)).toEqual(approved);
    expect(await service.getRefundInventoryCompensationReceipt(maker, f.refundId, body.idempotency_key)).toEqual(creationProof);
    const authoritative = await decodeInventoryDetail(await service.refundInventoryEffectDetail(checker, f.refundId), f.refundId);
    expect(authoritative.inventoryCompensations[0]).toEqual(approved);
    expect(() => assertInventoryAuthority(priorReview, approved, proof, authoritative)).not.toThrow();
    expect(() => assertInventoryAuthority(original, accepted, creationProof, authoritative)).not.toThrow();
    expect(await facts(f.refundId)).toEqual({ ...before, stock: Number(before.stock) + 2, marked: 2, movements: 1, events: 2 });
    expect(requestRefund).not.toHaveBeenCalled();
  });
  it("forbids both self-review outcomes and leaves rejected requests tied to their original keys", async () => {
    const f = await fixture(), body = createBody(f.itemIds), accepted = await service.createRefundInventoryCompensation(maker, f.refundId, body), before = await facts(f.refundId);
    for (const action of ["approve", "reject"] as const) await expect(service.transitionRefundInventoryCompensation(maker, accepted.id, reviewBody(action))).rejects.toMatchObject({ code: "REFUND_INVENTORY_COMPENSATION_SELF_APPROVAL_FORBIDDEN" });
    expect(await facts(f.refundId)).toEqual(before);
    const command = reviewBody("reject"), rejected = await service.transitionRefundInventoryCompensation(checker, accepted.id, command);
    const second = await service.createRefundInventoryCompensation(maker, f.refundId, createBody(f.itemIds));
    expect(second.id).not.toBe(accepted.id); expect(rejected.status).toBe("rejected");
    expect((await service.getRefundInventoryCompensationReceipt(maker, f.refundId, body.idempotency_key)).compensationId).toBe(accepted.id);
    expect((await service.getRefundInventoryCompensationReceipt(checker, f.refundId, command.idempotency_key)).action).toBe("reject");
    expect(await facts(f.refundId)).toEqual({ ...before, requests: 2, events: 3 });
  });
  it("uses current database grants for replay while allowing an auditor to verify an earlier own receipt", async () => {
    const f = await fixture(), body = createBody(f.itemIds), accepted = await service.createRefundInventoryCompensation(revokedMaker, f.refundId, body), before = await facts(f.refundId);
    await database.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1 and role='order_operator'", [revokedMaker.accountId]);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'auditor','active',$1,'Synthetic read-only transition')", [revokedMaker.accountId]);
    await expect(service.createRefundInventoryCompensation(revokedMaker, f.refundId, body)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect((await service.getRefundInventoryCompensationReceipt(revokedMaker, f.refundId, body.idempotency_key)).compensationId).toBe(accepted.id);
    await database.query("update platform_admin_role_assignments set status='revoked',revoked_at=now() where user_id=$1 and role='auditor'", [revokedMaker.accountId]);
    await expect(service.getRefundInventoryCompensationReceipt(revokedMaker, f.refundId, body.idempotency_key)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(await facts(f.refundId)).toEqual(before);
  });
  it("keeps real auditors read-only, excludes finance-only roles, and cannot proceed without governance", async () => {
    const f = await fixture(), before = await facts(f.refundId), body = createBody(f.itemIds);
    expect((await service.refundInventoryEffectDetail(auditor, f.refundId)).refundId).toBe(f.refundId);
    await expect(service.createRefundInventoryCompensation(auditor, f.refundId, body)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(service.refundInventoryEffectDetail(finance, f.refundId)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(createAfterSalesService(repository, gateway).createRefundInventoryCompensation(maker, f.refundId, body)).rejects.toMatchObject({ code: "REFUND_INVENTORY_AUTHORIZATION_REQUIRED" });
    expect(await facts(f.refundId)).toEqual(before);
  });
  it("refuses unrelated source keys and unapplied review projections", async () => {
    const f = await fixture(), accepted = await service.createRefundInventoryCompensation(maker, f.refundId, createBody(f.itemIds));
    for (const action of ["create", "approve"] as const) {
      const key = randomUUID();
      await database.query("insert into refund_inventory_compensation_events(compensation_id,actor_id,action,from_status,to_status,note,source_event_key,idempotency_key,request_fingerprint) values($1,$2,$3,$4,$5,'Synthetic unrelated evidence',$6,$7,repeat('f',64))", [accepted.id, checker.accountId,
        action === "create" ? "reject" : action, "pending", action === "create" ? "rejected" : "approved",
        action === "create" ? `unrelated-source:${key}` : `refund-inventory-compensation:action:${checker.accountId}:${key}`, key]);
      expect(await repository.getRefundInventoryCompensationReceipt(checker.accountId, f.refundId, key)).toBeNull();
    }
  });
});
