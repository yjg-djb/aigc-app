import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import { createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { createWechatpayOrderQuery } from "../../server/integrations/wechatpay-order-query.ts";
import { createPostgresWechatpayRefundCommandRepository } from "../../server/storage/postgres/wechatpay-refund-command-repository.ts";
import { createWechatpayRefundCommandService } from "../../server/orchestration/wechatpay-refund-command-service.ts";
import { createWechatpayQueryFixture } from "./wechatpay-query.ts";
import { refundInventoryAuthorityFingerprint } from "../../server/storage/postgres/refund-inventory-authority.ts";

export function registerWechatpayRefundCommandContracts(context: () => { database: Database; repository: PaymentRepository; userId: string; storeId: string }, order: () => Promise<{ orderId: string; fulfillmentId: string }>) {
  async function setup(collect = true) {
    const { database, repository, userId, storeId } = context(), target = await order(), f = createWechatpayQueryFixture();
    const key = randomUUID(), fingerprint = paymentFingerprint({ orderId: target.orderId, provider: "wechatpay" });
    const reserved = await repository.reserveIntent(userId, target.orderId, { provider: "wechatpay" }, key, fingerprint);
    const reference = createWechatpayPaymentReference(f.options.merchantId, reserved.attempt.id);
    await repository.completeIntent(userId, reserved.attempt.id, key, fingerprint, { provider: "wechatpay", providerPaymentId: reference.providerPaymentId, clientAction: {}, expiresAt: reserved.order.paymentDueAt });
    if (collect) await repository.applyProviderFact(await createWechatpayOrderQuery({ ...f.options, transport: async () => f.response(f.transaction(reference.outTradeNo)) }).queryPayment({ localPaymentId: reserved.attempt.id, orderId: target.orderId, provider: "wechatpay", providerPaymentId: reference.providerPaymentId, amountMinor: 10000, currency: "CNY" }));
    const adminId = randomUUID(), saleId = randomUUID(), refundId = randomUUID();
    await database.query("insert into profiles(id,identity_subject,identity_issuer,display_name) values($1::uuid,$2,'synthetic-refund','Synthetic refund admin')", [adminId, adminId]);
    await database.query("insert into account_roles(user_id,role,active,source) values($1::uuid,'admin',true,'synthetic')", [adminId]);
    await database.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount)
      values($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'refund_only','refund_processing','synthetic','Synthetic approved refund',50,50)`,
    [saleId, `WXRF-${saleId}`, target.orderId, target.fulfillmentId, userId, storeId]);
    await database.query(`insert into payment_refunds(id,refund_no,after_sale_id,order_id,payment_id,provider,amount,currency,status,requested_by,inventory_scope_fingerprint)
      values($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,'wechatpay',50,'CNY','processing',$6::uuid,$7)`, [refundId, `WXRF-${refundId}`, saleId, target.orderId, reserved.attempt.id, adminId, refundInventoryAuthorityFingerprint([])]);
    const calls: string[] = []; let lost = false, status = "PROCESSING", observedAt = f.now;
    const options = { ...f.options, now: () => observedAt, notifyUrl: "https://merchant.example.test/refunds", timeoutMs: 5000,
      async fetcher(url: string, init: RequestInit) {
        calls.push(init.method!); if (lost && init.method === "POST") throw new Error("Synthetic refund response lost");
        const signed = f.response({ refund_id: "500000000000000000000001", out_refund_no: refundId.replaceAll("-", ""), out_trade_no: reference.outTradeNo,
          transaction_id: "4200000000000000000000000001", status, channel: "ORIGINAL", create_time: new Date(f.now - 2000).toISOString(),
          ...(status === "SUCCESS" ? { success_time: new Date(f.now - 1000).toISOString() } : {}),
          amount: { total: 10000, refund: 5000, payer_total: 8000, payer_refund: 4000, discount_refund: 1000, settlement_total: 9000, settlement_refund: 4500, currency: "CNY" } }, observedAt);
        const response = new Response(new Uint8Array(signed.rawBody), { status: 200, headers: signed.headers }); Object.defineProperty(response, "url", { value: url }); return response;
      } };
    const store = createPostgresWechatpayRefundCommandRepository(database), policy = { merchantId: options.merchantId, notifyUrl: options.notifyUrl, reason: "Synthetic refund" };
    const service = () => createWechatpayRefundCommandService(createPostgresWechatpayRefundCommandRepository(database), options, policy.reason);
    return { database, userId, adminId, saleId, refundId, ...target, store, policy, service, options, calls, lose: () => { lost = true; }, status: (value: string) => { status = value; }, advance: () => { observedAt += 1000; } };
  }
  it("prepares exact refund context from authenticated payment evidence and records one dispatch before POST", async () => {
    const s = await setup(), result = await s.service().run(s.refundId);
    expect(result).toMatchObject({ dispatched: true, revision: 1, prepared: { request: { refundMinor: 5000, totalMinor: 10000 } }, observation: { status: "PROCESSING" } });
    expect(s.calls).toEqual(["POST"]);
    const rows = (await s.database.query("select event_type,signature_verified from payment_refund_events where refund_id=$1::uuid order by received_at,id", [s.refundId])).rows;
    expect(rows.map(row => row.event_type)).toEqual(["wechatpay_candidate_prepared", "wechatpay_candidate_dispatched", "wechatpay_candidate_observation"]);
    expect(rows.map(row => row.signature_verified)).toEqual([false, false, true]);
  });
  it("recovers a lost response in a new service instance using only the original refund GET", async () => {
    const s = await setup(); s.lose(); await expect(s.service().run(s.refundId)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_OUTCOME_UNKNOWN" });
    s.status("SUCCESS"); expect((await s.service().run(s.refundId)).observation?.status).toBe("SUCCESS"); expect(s.calls).toEqual(["POST", "GET"]);
  });
  it("a crash after the permanent claim but before network dispatch cannot reopen POST", async () => {
    const s = await setup(), prepared = await s.store.prepare(s.refundId, s.policy); await s.store.claim(prepared.prepared);
    await s.service().run(s.refundId); expect(s.calls).toEqual(["GET"]);
  });
  it("concurrent services serialize one dispatch and subsequent observations", async () => {
    const s = await setup(); await Promise.all([s.service().run(s.refundId), s.service().run(s.refundId)]);
    expect(s.calls.filter(method => method === "POST")).toHaveLength(1); expect(s.calls.filter(method => method === "GET")).toHaveLength(1);
    expect((await s.store.prepare(s.refundId, s.policy)).revision).toBe(1);
  });
  it("rejects changed policy or approved amount before another channel request", async () => {
    const s = await setup(); await s.service().run(s.refundId);
    await expect(s.store.prepare(s.refundId, { ...s.policy, reason: "Changed refund reason" })).rejects.toMatchObject({ code: "WECHATPAY_REFUND_COMMAND_CONFLICT" });
    await s.database.query("update after_sale_requests set approved_amount=49 where id=$1::uuid", [s.saleId]);
    await expect(s.service().run(s.refundId)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_COMMAND_CONFLICT" }); expect(s.calls).toEqual(["POST"]);
  });
  it("rejects an uncollected payment without preparing or dispatching a refund", async () => {
    const s = await setup(false); await expect(s.service().run(s.refundId)).rejects.toThrow(); expect(s.calls).toEqual([]);
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
  });
  it("rechecks revoked approval between preparation and the permanent dispatch claim", async () => {
    const s = await setup(), prepared = await s.store.prepare(s.refundId, s.policy);
    await s.database.query("update account_roles set active=false where user_id=$1::uuid and role='admin'", [s.adminId]);
    await expect(s.store.claim(prepared.prepared)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_APPROVAL_UNAVAILABLE" }); expect(s.calls).toEqual([]);
  });
  it("preserves a successful observation across restart and refuses later regression without business settlement", async () => {
    const s = await setup(); s.status("SUCCESS"); await s.service().run(s.refundId); s.status("PROCESSING");
    await expect(s.service().run(s.refundId)).rejects.toMatchObject({ code: "WECHATPAY_REFUND_COMMAND_CONFLICT" });
    expect((await s.store.prepare(s.refundId, s.policy)).observation?.status).toBe("SUCCESS");
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [s.refundId])).rows[0]!.status).toBe("processing");
    expect((await s.database.query("select refund_id from payment_refund_inventory_effects where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
  });
  it("cannot mutate persisted financial preparation evidence", async () => {
    const s = await setup(); await s.store.prepare(s.refundId, s.policy);
    await expect(s.database.query("update payment_refund_events set metadata='{}'::jsonb where refund_id=$1::uuid", [s.refundId])).rejects.toThrow();
  });
  it("retains the dispatch marker after observation persistence fails, then recovers by GET", async () => {
    const s = await setup(); let failSave = true;
    const failing = { ...s.store, async save(...args: Parameters<typeof s.store.save>) { if (failSave) throw new Error("Synthetic receipt storage unavailable"); return s.store.save(...args); } };
    await expect(createWechatpayRefundCommandService(failing, s.options, s.policy.reason).run(s.refundId)).rejects.toThrow("Synthetic receipt storage unavailable");
    failSave = false; await s.service().run(s.refundId); expect(s.calls).toEqual(["POST", "GET"]);
  });
  it("accepts a fresh signed observation of the same body without falsely reporting a replay conflict", async () => {
    const s = await setup(); const first = await s.service().run(s.refundId); s.advance(); const next = await s.service().run(s.refundId);
    expect(next.observation?.payloadHash).toBe(first.observation?.payloadHash); expect(next.revision).toBe(2);
    expect(next.observation!.observedAt > first.observation!.observedAt).toBe(true); expect(s.calls).toEqual(["POST", "GET"]);
  });
  it("invalid reason leaves no immutable preparation and a corrected policy can proceed", async () => {
    const s = await setup(); expect(() => createWechatpayRefundCommandService(s.store, s.options, "中".repeat(27))).toThrow();
    expect((await s.database.query("select id from payment_refund_events where refund_id=$1::uuid", [s.refundId])).rows).toHaveLength(0);
    await s.service().run(s.refundId); expect(s.calls).toEqual(["POST"]);
  });
}
