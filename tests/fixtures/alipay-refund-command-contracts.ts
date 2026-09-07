import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import { alipayReference } from "../../server/integrations/alipay-app-order.ts";
import { createAlipayOrderQuery } from "../../server/integrations/alipay-order-query.ts";
import { createPostgresAlipayRefundCommandRepository } from "../../server/storage/postgres/alipay-refund-command-repository.ts";
import { createAlipayRefundCommandService } from "../../server/orchestration/alipay-refund-command-service.ts";
import { alipayQueryBody, alipayQueryResponse } from "./alipay-query.ts";
import { alipayVerifierOptions } from "./alipay-app.ts";
import { alipayRefundCommandFixture } from "./alipay-refund-command.ts";
import { refundInventoryAuthorityFingerprint } from "../../server/storage/postgres/refund-inventory-authority.ts";

export function registerAlipayRefundCommandContracts(context: () => { database: Database; repository: PaymentRepository; userId: string; storeId: string }, order: () => Promise<{ orderId: string; fulfillmentId: string }>) {
  async function setup(collect = true) {
    const { database, repository, userId, storeId } = context(), target = await order(), options = { ...alipayVerifierOptions(), now: Date.now };
    const key = randomUUID(), fingerprint = paymentFingerprint({ orderId: target.orderId, provider: "alipay" });
    const reserved = await repository.reserveIntent(userId, target.orderId, { provider: "alipay" }, key, fingerprint);
    const reference = alipayReference(options, reserved.attempt.id);
    await repository.completeIntent(userId, reserved.attempt.id, key, fingerprint, { provider: "alipay", providerPaymentId: reference.providerPaymentId, clientAction: {}, expiresAt: reserved.order.paymentDueAt });
    if (collect) await repository.applyProviderFact(await createAlipayOrderQuery({ ...options, transport: async () => alipayQueryResponse(JSON.stringify(alipayQueryBody({ out_trade_no: reference.outTradeNo, total_amount: "100.00", send_pay_date: new Date(Date.now() + 8 * 3600000 - 60000).toISOString().slice(0, 19).replace("T", " ") }))) }).queryPayment({ localPaymentId: reserved.attempt.id, orderId: target.orderId, provider: "alipay", providerPaymentId: reference.providerPaymentId, amountMinor: 10000, currency: "CNY" }));
    const adminId = randomUUID(), saleId = randomUUID(), refundId = randomUUID();
    await database.query("insert into profiles(id,identity_subject,identity_issuer,display_name) values($1::uuid,$2,'synthetic-refund','Synthetic refund admin')", [adminId, adminId]);
    await database.query("insert into account_roles(user_id,role,active,source) values($1::uuid,'admin',true,'synthetic')", [adminId]);
    await database.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount)
      values($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'refund_only','refund_processing','synthetic','Synthetic approved refund',50,50)`,
    [saleId, `ALRF-${saleId}`, target.orderId, target.fulfillmentId, userId, storeId]);
    await database.query(`insert into payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,requested_by,inventory_scope_fingerprint)
      values($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,'alipay',50,'CNY','processing',$6::uuid,$7)`, [refundId, `ALRF-${refundId}`, saleId, target.orderId, reserved.attempt.id, adminId, refundInventoryAuthorityFingerprint([])]);
    const f = alipayRefundCommandFixture(refundId, reference.outTradeNo), store = createPostgresAlipayRefundCommandRepository(database);
    const service = () => createAlipayRefundCommandService(createPostgresAlipayRefundCommandRepository(database), f.options, f.policy.reason);
    return { database, userId, adminId, saleId, refundId, ...target, store, service, ...f };

  }
  it("prepares exact refund context from authenticated payment evidence and records one dispatch before POST", async () => {
    const s = await setup(), result = await s.service().run(s.refundId);
    expect(result).toMatchObject({ dispatched: true, revision: 1, prepared: { request: { refundMinor: 5000, totalMinor: 10000 } }, observation: { status: "query_required" } });
    expect(s.calls).toEqual(["alipay.trade.refund"]);
    const rows = (await s.database.query("select event_type,signature_verified from payment_refund_events where refund_id=$1::uuid order by received_at,id", [s.refundId])).rows;
    expect(rows.map(row => row.event_type)).toEqual(["alipay_candidate_prepared", "alipay_candidate_dispatched", "alipay_candidate_observation"]);
    expect(rows.map(row => row.signature_verified)).toEqual([false, false, true]);
  });
  it("recovers a lost response in a new service instance using only the original refund query", async () => {
    const s = await setup(); s.lose(); await expect(s.service().run(s.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_OUTCOME_UNKNOWN" });
    expect((await s.service().run(s.refundId)).observation?.status).toBe("succeeded"); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("a crash after the permanent claim but before network dispatch cannot reopen POST", async () => {
    const s = await setup(), prepared = await s.store.prepare(s.refundId, s.policy); await s.store.claim(prepared.prepared);
    await s.service().run(s.refundId); expect(s.calls).toEqual(["alipay.trade.fastpay.refund.query"]);
  });
  it("concurrent services serialize one dispatch and subsequent observations", async () => {
    const s = await setup(); await Promise.allSettled([s.service().run(s.refundId), s.service().run(s.refundId)]);
    expect(s.calls.filter(method => method === "alipay.trade.refund")).toHaveLength(1); expect(s.calls.filter(method => method === "alipay.trade.fastpay.refund.query")).toHaveLength(1);
    expect((await s.store.prepare(s.refundId, s.policy)).observation?.status).toBe("succeeded");
  });
  it("rejects changed policy or approved amount before another channel request", async () => {
    const s = await setup(); await s.service().run(s.refundId);
    await expect(s.store.prepare(s.refundId, { ...s.policy, reason: "Changed refund reason" })).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_CONFLICT" });
    await s.database.query("update after_sale_requests set approved_amount=49 where id=$1::uuid", [s.saleId]);
    await expect(s.service().run(s.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_CONFLICT" }); expect(s.calls).toEqual(["alipay.trade.refund"]);
  });
  it("rejects an uncollected payment without preparing or dispatching a refund", async () => {
    const s = await setup(false); await expect(s.service().run(s.refundId)).rejects.toThrow(); expect(s.calls).toEqual([]);
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
  });
  it("rechecks revoked approval between preparation and the permanent dispatch claim", async () => {
    const s = await setup(), prepared = await s.store.prepare(s.refundId, s.policy);
    await s.database.query("update account_roles set active=false where user_id=$1::uuid and role='admin'", [s.adminId]);
    await expect(s.store.claim(prepared.prepared)).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" }); expect(s.calls).toEqual([]);
  });
  it("preserves a successful observation across restart and refuses later regression without business settlement", async () => {
    const s = await setup(); const accepted = await s.service().run(s.refundId); await s.service().run(s.refundId);
    await expect(s.store.save(accepted.prepared, "accepted", accepted.observation!)).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_CONFLICT" });
    expect((await s.store.prepare(s.refundId, s.policy)).observation?.status).toBe("succeeded");
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [s.refundId])).rows[0]!.status).toBe("processing");
    expect((await s.database.query("select refund_id from payment_refund_inventory_effects where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
  });
  it("cannot mutate persisted financial preparation evidence", async () => {
    const s = await setup(); await s.store.prepare(s.refundId, s.policy);
    await expect(s.database.query("update payment_refund_events set metadata='{}'::jsonb where refund_id=$1::uuid", [s.refundId])).rejects.toThrow();
  });
  it("retains the dispatch marker after observation persistence fails, then recovers by original query", async () => {
    const s = await setup(); let failSave = true;
    const failing = { ...s.store, async save(...args: Parameters<typeof s.store.save>) { if (failSave) throw new Error("Synthetic receipt storage unavailable"); return s.store.save(...args); } };
    await expect(createAlipayRefundCommandService(failing, s.options, s.policy.reason).run(s.refundId)).rejects.toThrow("Synthetic receipt storage unavailable");
    failSave = false; await s.service().run(s.refundId); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("accepts a fresh signed observation of the same body without falsely reporting a replay conflict", async () => {
    const s = await setup(); await s.service().run(s.refundId); const first = await s.service().run(s.refundId); s.advance(); const next = await s.service().run(s.refundId);
    expect(next.observation?.payloadHash).toBe(first.observation?.payloadHash); expect(next.revision).toBe(3);
    expect(next.observation!.observedAt > first.observation!.observedAt).toBe(true); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query", "alipay.trade.fastpay.refund.query"]);
  });
  it("invalid reason leaves no immutable preparation and a corrected policy can proceed", async () => {
    const s = await setup(); expect(() => createAlipayRefundCommandService(s.store, s.options, "中".repeat(86))).toThrow();
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
    await s.service().run(s.refundId); expect(s.calls).toEqual(["alipay.trade.refund"]);
  });
  it("rejects changed merchant or signing key fingerprints without reopening dispatch", async () => {
    const s = await setup(); await s.service().run(s.refundId);
    for (const change of [{ appId: "2021000000000002" }, { sellerId: "2088000000000002" }, { signatureKeySha256: "b".repeat(64) }, { signingKeySha256: "c".repeat(64) }]) {
      await expect(s.store.prepare(s.refundId, { ...s.policy, ...change })).rejects.toThrow();
    }
    expect(s.calls).toEqual(["alipay.trade.refund"]);
  });
  it("rejects mismatched or malformed authenticated observation fields without journal growth", async () => {
    const s = await setup(), first = await s.service().run(s.refundId), confirmed = await s.service().run(s.refundId);
    for (const change of [{ localRefundId: randomUUID() }, { transactionId: "2026090622001400000000000002" }, { refundMinor: 4999 }, { totalMinor: 9999 },
      { outRequestNo: randomUUID().replaceAll("-", "") }, { signatureKeySha256: "f".repeat(64) }, { signedBodySha256: "bad" }, { payloadHash: "bad" },
      { observedAt: "yesterday" }, { observedAt: "2000-01-01T00:00:00.000Z" }, { succeededAt: "invalid" }, { cumulativeRefundMinor: 5000 }]) {
      await expect(s.store.save(confirmed.prepared, "observed", { ...confirmed.observation!, ...change })).rejects.toThrow();
    }
    await expect(s.store.save(first.prepared, "observed", first.observation!)).rejects.toThrow();
    expect((await s.store.prepare(s.refundId, s.policy)).revision).toBe(2);
  });
  it("replaying exactly the same authenticated observation does not append another revision", async () => {
    const s = await setup(), first = await s.service().run(s.refundId);
    expect((await s.store.save(first.prepared, "accepted", first.observation!)).revision).toBe(1);
  });
  it("rejects an approval exceeding the original collection before journaling", async () => {
    const s = await setup();
    await s.database.query("update after_sale_requests set approved_amount=101,requested_amount=101 where id=$1::uuid", [s.saleId]);
    await s.database.query("update payment_refunds set amount=101 where id=$1::uuid", [s.refundId]);
    await expect(s.service().run(s.refundId)).rejects.toThrow();
    expect(s.calls).toEqual([]);
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
  });
  it("clones preparation policy before the database transaction yields", async () => {
    const s = await setup(), policy = { ...s.policy }, pending = s.store.prepare(s.refundId, policy); policy.reason = "Changed after call";
    expect((await pending).prepared.policy.reason).toBe(s.policy.reason);
  });
  it("revoked approval after dispatch still permits read-only original refund recovery", async () => {
    const s = await setup(); s.lose(); await expect(s.service().run(s.refundId)).rejects.toThrow();
    await s.database.query("update account_roles set active=false where user_id=$1::uuid and role='admin'", [s.adminId]);
    expect((await s.service().run(s.refundId)).observation?.status).toBe("succeeded");
    expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
}
