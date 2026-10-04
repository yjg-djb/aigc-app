import { createPostgresPlatformGovernanceRepository } from "../../server/storage/postgres/platform-governance-repository.ts";
import { constants, randomUUID, sign } from "node:crypto";
import { expect, it } from "vitest";
import type { Database, QueryExecutor } from "../../server/core/database.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import { alipayReference } from "../../server/integrations/alipay-app-order.ts";
import { createAlipayOrderQuery } from "../../server/integrations/alipay-order-query.ts";
import { createPostgresAlipayRefundCommandRepository } from "../../server/storage/postgres/alipay-refund-command-repository.ts";
import { createPostgresAlipayRefundBusinessRepository } from "../../server/storage/postgres/alipay-refund-business-repository.ts";
import { createAlipayRefundCommandService } from "../../server/orchestration/alipay-refund-command-service.ts";
import { createAlipayRefundBusinessService } from "../../server/orchestration/alipay-refund-business-service.ts";
import { alipayVerifierOptions, alipayPlatformKeys } from "./alipay-app.ts";
import { alipayQueryBody, alipayQueryResponse } from "./alipay-query.ts";

export function createAlipayRefundBusinessFixture(context: () => { database: Database; repository: PaymentRepository; userId: string; storeId: string }, order: () => Promise<{ orderId: string; fulfillmentId: string }>) {
  async function setup(type = "refund_only", amount = 50, collect = true, sellerId = "2088000000000001") {
    const { database, repository, userId, storeId } = context(), target = await order(), collectionOptions = { ...alipayVerifierOptions(), sellerId, now: Date.now };
    const key = randomUUID(), fingerprint = paymentFingerprint({ orderId: target.orderId, provider: "alipay" });
    const reserved = await repository.reserveIntent(userId, target.orderId, { provider: "alipay" }, key, fingerprint);
    const reference = alipayReference(collectionOptions, reserved.attempt.id);
    await repository.completeIntent(userId, reserved.attempt.id, key, fingerprint, { provider: "alipay", providerPaymentId: reference.providerPaymentId, clientAction: {}, expiresAt: reserved.order.paymentDueAt });
    if (collect) await repository.applyProviderFact(await createAlipayOrderQuery({ ...collectionOptions, transport: async () => alipayQueryResponse(JSON.stringify(alipayQueryBody({ out_trade_no: reference.outTradeNo, total_amount: "100.00", send_pay_date: new Date(Date.now() + 8 * 3600000 - 60000).toISOString().slice(0, 19).replace("T", " ") }))) }).queryPayment({ localPaymentId: reserved.attempt.id, orderId: target.orderId, provider: "alipay", providerPaymentId: reference.providerPaymentId, amountMinor: 10000, currency: "CNY" }));
    const adminId = randomUUID(), saleId = randomUUID(), productId = randomUUID(), variantId = randomUUID(), priceVersion = randomUUID(), itemId = randomUUID();
    await database.query("insert into profiles(id,identity_subject,identity_issuer,display_name) values($1::uuid,$2,'synthetic-refund-business','Synthetic admin')", [adminId, adminId]);
    await database.query("insert into account_roles(user_id,role,active,source) values($1::uuid,'admin',true,'synthetic')", [adminId]);
    await database.query("insert into products(id,store_id,sku,name,category,base_price,price_version,status) values($1::uuid,$2::uuid,$3,'Synthetic product','contract',100,$4::uuid,'active')", [productId, storeId, productId, priceVersion]);
    await database.query("insert into product_variants(id,product_id,name,sku,price,price_version,stock) values($1::uuid,$2::uuid,'Synthetic variant',$3,100,$4::uuid,10)", [variantId, productId, variantId, priceVersion]);
    await database.query("insert into order_items(id,order_id,fulfillment_id,product_id,variant_id,store_id,product_name,sku,unit_price,quantity,line_total,price_version) values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::uuid,$6::uuid,'Synthetic product',$7,100,1,100,$8::uuid)", [itemId, target.orderId, target.fulfillmentId, productId, variantId, storeId, productId, priceVersion]);
    await database.query(`insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,approved_amount,return_received_at,inspected_at)
      values($1::uuid,$2,$3::uuid,$4::uuid,$5::uuid,$6::uuid,$7,'approved_pending_refund','synthetic','Synthetic approved refund',$8,$8,case when $7='return_refund' then now() end,case when $7='return_refund' then now() end)`,
    [saleId, `ALBS-${saleId}`, target.orderId, target.fulfillmentId, userId, storeId, type, amount]);
    const principal: IdentityPrincipal = { accountId: adminId, subject: adminId, issuer: "synthetic-refund-business", email: null, displayName: "Synthetic admin", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
    const platform = createPostgresPlatformGovernanceRepository(database);
    await database.query("insert into platform_admin_role_assignments(user_id,role,status,assigned_by,reason) values($1,'finance_operator','active',$1,'Synthetic finance permission')", [adminId]);
    const calls: string[] = []; let status = "REFUND_SUCCESS", lost = false, providerTime: string | undefined;
    const options = { ...collectionOptions, timeoutMs: 5000,
      async fetcher(url: string, init: RequestInit) {
        const fields = new URLSearchParams(String(init.body)), method = fields.get("method")!, query = method === "alipay.trade.fastpay.refund.query";
        const biz = JSON.parse(fields.get("biz_content")!) as { out_request_no: string };
        calls.push(method); if (!query && lost) throw new Error("Synthetic lost response");
        const raw = JSON.stringify({ code: "10000", trade_no: "2026090622001400000000000001", out_trade_no: reference.outTradeNo,
          ...(query ? { out_request_no: biz.out_request_no, total_amount: "100.00", refund_amount: amount.toFixed(2), refund_status: status, gmt_refund_pay: providerTime }
            : { refund_fee: amount.toFixed(2), fund_change: "Y" }) });
        const signature = sign("RSA-SHA256", Buffer.from(raw), { key: alipayPlatformKeys.privateKey, padding: constants.RSA_PKCS1_PADDING }).toString("base64");
        const response = new Response(`{"${query ? "alipay_trade_fastpay_refund_query_response" : "alipay_trade_refund_response"}":${raw},"sign":${JSON.stringify(signature)}}`, { headers: { "content-type": "application/json" } });
        Object.defineProperty(response, "url", { value: url }); return response;
      } };
    const business = createPostgresAlipayRefundBusinessRepository(database), runner = () => createAlipayRefundCommandService(createPostgresAlipayRefundCommandRepository(database), options, "Synthetic refund");
    const service = () => createAlipayRefundBusinessService(business, runner(), options, "Synthetic refund", platform);
    const intent = randomUUID(), prepare = () => service().prepare(principal, saleId, intent);
    const stock = async () => Number((await database.query("select stock from product_variants where id=$1::uuid", [variantId])).rows[0]!.stock);
    return { database, platform, business, runner, service, prepare, options, principal, intent, saleId, adminId, variantId, itemId, paymentId: reserved.attempt.id, ...target, calls, stock,
      state: (value: string) => { status = value; }, time: (value: string) => { providerTime = value; }, lose: () => { lost = true; } };
  }
  return setup;
}

export function registerAlipayRefundBusinessContracts(context: () => { database: Database; repository: PaymentRepository; userId: string; storeId: string }, order: () => Promise<{ orderId: string; fulfillmentId: string }>) {
  const setup = createAlipayRefundBusinessFixture(context, order);
  it("atomically authorizes an approved refund with frozen items, receipt and preparation without network dispatch", async () => {
    const s = await setup(), auth = await s.prepare(); expect(auth.replayed).toBe(false); expect(s.calls).toEqual([]);
    expect((await s.database.query("select status,amount,inventory_expected_item_count from payment_refunds where id=$1::uuid", [auth.refundId])).rows[0]).toEqual({ status: "processing", amount: "50.00", inventory_expected_item_count: 1 });
    expect((await s.database.query("select order_item_id from payment_refund_inventory_scope_items where refund_id=$1::uuid", [auth.refundId])).rows).toEqual([{ order_item_id: s.itemId }]);
    expect((await s.database.query("select id from payment_refund_commands where refund_id=$1::uuid", [auth.refundId])).rows).toHaveLength(0);
    expect(await s.stock()).toBe(10);
  });
  it("serializes concurrent authorization replay into one refund and one receipt", async () => {
    const s = await setup(), results = await Promise.all([s.prepare(), s.prepare()]);
    expect(new Set(results.map(r => r.refundId)).size).toBe(1); expect(results.map(r => r.replayed).sort()).toEqual([false, true]);
  });
  it("rejects reuse of an authorization key against another after-sale", async () => {
    const s = await setup(); await s.prepare();
    await expect(s.service().prepare(s.principal, randomUUID(), s.intent)).rejects.toMatchObject({ code: "AFTER_SALE_IDEMPOTENCY_CONFLICT" });
  });
  it("rejects revoked database admin authority despite an admin principal", async () => {
    const s = await setup(); await s.database.query("update account_roles set active=false where user_id=$1::uuid", [s.adminId]);
    await expect(s.prepare()).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" }); expect(s.calls).toEqual([]);
  });
  it("rejects inactive profiles before creating authorization evidence", async () => {
    const s = await setup(); await s.database.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [s.adminId]);
    await expect(s.prepare()).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" });
  });
  it("rolls back refund, inventory authority and sale status when a marked-paid payment lacks signed collection evidence", async () => {
    const s = await setup("refund_only", 50, false);
    await s.database.query("update payments set status='succeeded' where id=$1::uuid", [s.paymentId]);
    await s.database.query("update orders set payment_status='paid' where id=$1::uuid", [s.orderId]);
    await expect(s.prepare()).rejects.toMatchObject({ code: "ALIPAY_REFUND_PAYMENT_FACT_UNAVAILABLE" });
    expect((await s.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [s.saleId])).rows).toHaveLength(0);
    expect((await s.database.query("select status from after_sale_requests where id=$1::uuid", [s.saleId])).rows[0]!.status).toBe("approved_pending_refund");
    expect((await s.database.query("select response_id from after_sale_idempotency where actor_id=$1::uuid", [s.adminId])).rows).toHaveLength(0);
  });
  it("rejects authorization before platform approval", async () => {
    const s = await setup(); await s.database.query("update after_sale_requests set status='pending_platform' where id=$1::uuid", [s.saleId]);
    await expect(s.prepare()).rejects.toThrow(); expect(s.calls).toEqual([]);
  });
  it("requires the original query even when create reports fund_change Y", async () => {
    const s = await setup(), auth = await s.prepare();
    expect((await s.service().reconcile(auth.refundId)).status).toBe("waiting");
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [auth.refundId])).rows[0]!.status).toBe("processing");
    expect((await s.service().reconcile(auth.refundId)).status).toBe("succeeded");
    expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]); expect(await s.stock()).toBe(10);
    expect((await s.database.query("select status from payments where id=$1::uuid", [s.paymentId])).rows[0]!.status).toBe("partially_refunded");
    expect((await s.service().reconcile(auth.refundId)).replayed).toBe(true); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
    expect((await s.prepare()).refundId).toBe(auth.refundId);
  });
  it("settles a full unshipped cancellation once with stock restoration and two exact ledger entries", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.service().reconcile(auth.refundId);
    expect(await s.service().reconcile(auth.refundId)).toMatchObject({ status: "succeeded", inventoryDecision: "inventory_restored" });
    expect(await s.stock()).toBe(11);
    expect((await s.database.query("select status from payments where id=$1::uuid", [s.paymentId])).rows[0]!.status).toBe("refunded");
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]!.status).toBe("refunded");
    const rows = (await s.database.query("select entry_type,amount from store_settlement_entries where payment_refund_id=$1::uuid order by entry_type", [auth.refundId])).rows;
    const rate = Number((await s.database.query("select commission_rate from stores where id=(select store_id from after_sale_requests where id=$1::uuid)", [s.saleId])).rows[0]!.commission_rate);
    expect(rows).toEqual([{ entry_type: "commission_refund", amount: (100 * rate).toFixed(2) }, { entry_type: "refund", amount: "-100.00" }]);
  });
  it("restores an inspected returned item on a successful original refund query", async () => {
    const s = await setup("return_refund", 100), auth = await s.prepare(); await s.service().reconcile(auth.refundId);
    expect((await s.service().reconcile(auth.refundId)).inventoryDecision).toBe("inventory_restored"); expect(await s.stock()).toBe(11);
  });
  it("records item drift for inventory reconciliation without undoing an authoritative refund", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.service().reconcile(auth.refundId);
    await s.database.query("update order_items set quantity=2 where id=$1::uuid", [s.itemId]);
    expect(await s.service().reconcile(auth.refundId)).toMatchObject({ status: "succeeded", inventoryDecision: "inventory_scope_item_mismatch" }); expect(await s.stock()).toBe(10);
  });
  it("keeps an unconfirmed query reserved with no settlement or automatic resend", async () => {
    const s = await setup(), auth = await s.prepare(); await s.service().reconcile(auth.refundId); s.state("REFUND_PROCESSING");
    await expect(s.service().reconcile(auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_QUERY_UNCONFIRMED" });
    expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [auth.refundId])).rows[0]!.status).toBe("processing"); expect(await s.stock()).toBe(10);
    expect((await s.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [auth.refundId])).rows).toHaveLength(0);
    expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("rolls back inventory and statuses when ledger persistence fails, then applies the same saved query", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.runner().run(auth.refundId);  await s.runner().run(auth.refundId);
    const failing: Database = { ...s.database, run: operation => s.database.run(tx => operation({ query: ((sql: string, params?: readonly unknown[]) => {
      if (sql.includes("insert into store_settlement_entries")) throw new Error("Synthetic ledger unavailable"); return tx.query(sql, params);
    }) as QueryExecutor["query"] })) };
    await expect(createPostgresAlipayRefundBusinessRepository(failing).applyLatest(auth.refundId)).rejects.toThrow("Synthetic ledger unavailable");
    expect(await s.stock()).toBe(10); expect((await s.database.query("select status from payment_refunds where id=$1::uuid", [auth.refundId])).rows[0]!.status).toBe("processing");
    expect((await s.database.query("select refund_id from payment_refund_inventory_effects where refund_id=$1::uuid", [auth.refundId])).rows).toHaveLength(0);
    expect((await s.business.applyLatest(auth.refundId)).status).toBe("succeeded"); expect(await s.stock()).toBe(11); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("serializes concurrent projection without duplicate stock, ledger or outbox effects", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.runner().run(auth.refundId);  await s.runner().run(auth.refundId);
    const results = await Promise.all([s.business.applyLatest(auth.refundId), s.business.applyLatest(auth.refundId)]);
    expect(results.map(r => r.replayed).sort()).toEqual([false, true]); expect(await s.stock()).toBe(11);
    expect((await s.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [auth.refundId])).rows).toHaveLength(2);
    expect((await s.database.query("select id from commerce_outbox where event_key=$1", [`alipay-refund-applied:${auth.refundId}`])).rows).toHaveLength(1);
  });
  it("recovers an unknown POST by original refund query and projects success without another POST", async () => {
    const s = await setup(), auth = await s.prepare(); s.lose(); await expect(s.service().reconcile(auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_OUTCOME_UNKNOWN" });
     expect((await s.service().reconcile(auth.refundId)).status).toBe("succeeded"); expect(s.calls).toEqual(["alipay.trade.refund", "alipay.trade.fastpay.refund.query"]);
  });
  it("rejects changed approved amount before projecting a saved success", async () => {
    const s = await setup(), auth = await s.prepare(); await s.runner().run(auth.refundId);  await s.runner().run(auth.refundId);
    await s.database.query("update after_sale_requests set approved_amount=49 where id=$1::uuid", [s.saleId]);
    await expect(s.business.applyLatest(auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_CONFLICT" });
    expect((await s.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [auth.refundId])).rows).toHaveLength(0);
  });
  it("respects a prior legacy action receipt under the shared idempotency namespace", async () => {
    const s = await setup(); await s.database.query("insert into after_sale_idempotency(actor_id,scope,idempotency_key,request_fingerprint,response_id) values($1::uuid,'create',$2::uuid,$3,$4::uuid)", [s.adminId, s.intent, "a".repeat(64), s.saleId]);
    await expect(s.prepare()).rejects.toMatchObject({ code: "AFTER_SALE_IDEMPOTENCY_CONFLICT" });
  });
  it("rechecks profile deactivation before the first permanent dispatch", async () => {
    const s = await setup(), auth = await s.prepare(); await s.database.query("update profiles set account_status='deletion_scheduled' where id=$1::uuid", [s.adminId]);
    await expect(s.service().reconcile(auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_APPROVAL_UNAVAILABLE" }); expect(s.calls).toEqual([]);
  });
  it("records server confirmation time without inventing a provider refund time", async () => {
    const s = await setup(), auth = await s.prepare(); await s.service().reconcile(auth.refundId); await s.service().reconcile(auth.refundId);
    const row = (await s.database.query("select metadata from payment_refund_events where source_event_key=$1", [`alipay-refund-applied:${auth.refundId}`])).rows[0]!;
    expect(row.metadata).toMatchObject({ completionTimeSource: "server_query_confirmation", providerSucceededAt: null });
    const refund = (await s.database.query("select provider_refund_id,completed_at from payment_refunds where id=$1::uuid", [auth.refundId])).rows[0]!;
    expect(refund.provider_refund_id).toBe(auth.refundId.replaceAll("-", ""));
    const completedAt = refund.completed_at;
    expect(completedAt instanceof Date ? completedAt.toISOString() : new Date(String(completedAt)).toISOString()).toBe((row.metadata as { confirmedAt: string }).confirmedAt);
  });
  it("preserves an authenticated provider refund time when available", async () => {
    const s = await setup(), auth = await s.prepare(), at = Math.floor((Date.now() - 10000) / 1000) * 1000;
    s.time(new Date(at + 8 * 3600000).toISOString().slice(0, 19).replace("T", " "));
    await s.service().reconcile(auth.refundId); await s.service().reconcile(auth.refundId);
    expect((await s.database.query("select metadata from payment_refund_events where source_event_key=$1", [`alipay-refund-applied:${auth.refundId}`])).rows[0]!.metadata)
      .toMatchObject({ completionTimeSource: "provider_refund_time", providerSucceededAt: new Date(at).toISOString() });
  });
  it("rejects changed reason under the original authorization idempotency key", async () => {
    const s = await setup(); await s.prepare();
    await expect(createAlipayRefundBusinessService(s.business, s.runner(), s.options, "Changed reason", s.platform).prepare(s.principal, s.saleId, s.intent)).rejects.toMatchObject({ code: "AFTER_SALE_IDEMPOTENCY_CONFLICT" });
    expect(s.calls).toEqual([]);
  });
  it("rejects cross-merchant policy before authorization persists any refund", async () => {
    const s = await setup();
    await expect(createAlipayRefundBusinessService(s.business, s.runner(), { ...s.options, sellerId: "2088000000000002" }, "Synthetic refund", s.platform).prepare(s.principal, s.saleId, s.intent)).rejects.toThrow();
    expect((await s.database.query("select id from payment_refunds where after_sale_id=$1::uuid", [s.saleId])).rows).toHaveLength(0);
    expect((await s.database.query("select status from after_sale_requests where id=$1::uuid", [s.saleId])).rows[0]!.status).toBe("approved_pending_refund");
  });
  it("rolls back settlement and inventory when outbox persistence fails", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.runner().run(auth.refundId); await s.runner().run(auth.refundId);
    const failing: Database = { ...s.database, run: operation => s.database.run(tx => operation({ query: ((sql: string, params?: readonly unknown[]) => {
      if (sql.includes("insert into commerce_outbox")) throw new Error("Synthetic outbox unavailable"); return tx.query(sql, params);
    }) as QueryExecutor["query"] })) };
    await expect(createPostgresAlipayRefundBusinessRepository(failing).applyLatest(auth.refundId)).rejects.toThrow("Synthetic outbox unavailable");
    expect(await s.stock()).toBe(10);
    expect((await s.database.query("select id from store_settlement_entries where payment_refund_id=$1::uuid", [auth.refundId])).rows).toHaveLength(0);
    expect((await s.business.applyLatest(auth.refundId)).status).toBe("succeeded"); expect(await s.stock()).toBe(11);
  });
  it("revalidates observation bindings at the settlement boundary", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.runner().run(auth.refundId); await s.runner().run(auth.refundId);
    const corrupted: Database = { ...s.database, run: operation => s.database.run(tx => operation({ query: (async (sql: string, params?: readonly unknown[]) => {
      const result = await tx.query(sql, params);
      if (!sql.includes("select * from payment_refund_events")) return result;
      return { ...result, rows: result.rows.map(row => { const metadata = row.metadata as { observation: object }; return { ...row, metadata: { ...metadata, observation: { ...metadata.observation, refundMinor: 1 } } }; }) };
    }) as QueryExecutor["query"] })) };
    await expect(createPostgresAlipayRefundBusinessRepository(corrupted).applyLatest(auth.refundId)).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_CONFLICT" });
    expect(await s.stock()).toBe(10); expect((await s.business.applyLatest(auth.refundId)).status).toBe("succeeded");
  });
  it("does not restore a cancellation item after fulfillment has shipped", async () => {
    const s = await setup("cancel_refund", 100), auth = await s.prepare(); await s.runner().run(auth.refundId);
    await s.database.query("update order_fulfillments set status='shipped',shipped_at=now() where id=$1::uuid", [s.fulfillmentId]);
    expect(await s.service().reconcile(auth.refundId)).toMatchObject({ status: "succeeded", inventoryDecision: "cancel_refund_fulfillment_advanced" });
    expect(await s.stock()).toBe(10);
  });
}
