import { createHash, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresWechatpayPrepayRepository } from "../../server/storage/postgres/wechatpay-prepay-repository.ts";
import { createWechatpayPrepayService } from "../../server/orchestration/wechatpay-prepay-service.ts";
import { createWechatpayAppOrderExchange } from "../../server/integrations/wechatpay-app-order-exchange.ts";
import { createWechatpayAppOrderHttpTransport } from "../../server/integrations/wechatpay-app-order-http.ts";
import { createWechatpayPaymentFactVerifier, createWechatpayPaymentReference } from "../../server/integrations/wechatpay-payment-fact.ts";
import { createWechatpayQueryScheduler } from "../../server/orchestration/wechatpay-query-scheduler.ts";
import { createWechatpayQueryFixture } from "./wechatpay-query.ts";
import { createWechatpayNotificationFixture } from "./wechatpay-notification.ts";

export function registerWechatpayPrepayContracts(
  context: () => { database: Database; repository: PaymentRepository; userId: string },
  order: () => Promise<{ orderId: string; fulfillmentId: string }>,
) {
  async function setup() {
    const { database, repository, userId } = context(), target = await order(), key = randomUUID();
    const fingerprint = paymentFingerprint({ orderId: target.orderId, provider: "wechatpay" });
    const reserved = await repository.reserveIntent(userId, target.orderId, { provider: "wechatpay" }, key, fingerprint);
    const request = { localPaymentId: reserved.attempt.id, orderId: target.orderId, orderNo: reserved.order.orderNo,
      provider: "wechatpay", amountMinor: 10000, currency: "CNY", expiresAt: reserved.order.paymentDueAt, idempotencyKey: key };
    const fixture = createWechatpayQueryFixture(), store = createPostgresWechatpayPrepayRepository(database);
    const options = { ...fixture.options, notifyUrl: "https://merchant.example.test/payments/wechatpay", transport: async () => fixture.response({ prepay_id: "synthetic-prepay" }) };
    const description = "Synthetic physical order";
    const scope = { userId, fingerprint, request, merchantId: options.merchantId,
      contextHash: createHash("sha256").update(JSON.stringify([options.merchantId, options.appId, options.notifyUrl, description])).digest("hex") };
    const reference = createWechatpayPaymentReference(options.merchantId, request.localPaymentId);
    const read = async () => (await database.query("select status,provider_payment_id,client_action,metadata from payments where id=$1::uuid", [request.localPaymentId])).rows[0];
    return { ...target, database, repository, userId, request, fingerprint, fixture, store, options, description, scope, reference, read };
  }
  it("persists a verified prepay receipt through bounded HTTP and replays after service recreation without leaking it", async () => {
    const s = await setup(); let calls = 0;
    const options = { ...s.options, transport: createWechatpayAppOrderHttpTransport({ timeoutMs: 5000, fetcher: async (url, init) => {
      calls++; expect(init.method).toBe("POST");
      // Binding and query job must already be committed when any network effect begins.
      expect(await s.read()).toMatchObject({ provider_payment_id: s.reference.providerPaymentId, client_action: {}, status: "pending" });
      expect((await s.database.query("select id from payment_query_jobs where payment_id=$1::uuid", [s.request.localPaymentId])).rows).toHaveLength(1);
      const signed = s.fixture.response({ prepay_id: "synthetic-prepay" }), response = new Response(signed.rawBody, { status: 200, headers: signed.headers });
      Object.defineProperty(response, "url", { value: url }); return response;
    } }) };
    const first = await createWechatpayPrepayService(s.store, options).create(s.userId, s.fingerprint, s.request, s.description);
    expect(first).toMatchObject({ status: "receipt_saved", receipt: { prepayId: "synthetic-prepay", reference: s.reference } });
    expect(await createWechatpayPrepayService(createPostgresWechatpayPrepayRepository(s.database), options).create(s.userId, s.fingerprint, s.request, s.description)).toEqual(first);
    expect(calls).toBe(1);
    const publicValue = JSON.stringify(await s.repository.authority(s.userId, s.orderId));
    expect(publicValue).not.toContain("synthetic-prepay"); expect(publicValue).not.toContain("wechatpay_prepay");
    expect(JSON.stringify(await s.read())).not.toMatch(/Authorization|PRIVATE KEY|Wechatpay-Signature/u);
  });
  it("serializes simultaneous service instances into exactly one durable POST claim", async () => {
    const s = await setup(); let calls = 0;
    const options = { ...s.options, transport: async () => { calls++; return s.fixture.response({ prepay_id: "parallel-prepay" }); } };
    const results = await Promise.all(Array.from({ length: 4 }, () => createWechatpayPrepayService(createPostgresWechatpayPrepayRepository(s.database), options).create(s.userId, s.fingerprint, s.request, s.description)));
    expect(calls).toBe(1); expect(results.some(result => result.status === "receipt_saved")).toBe(true);
    expect((await s.database.query("select id from payment_query_jobs where payment_id=$1::uuid", [s.request.localPaymentId])).rows).toHaveLength(1);
  });
  it("recovers an uncertain POST after restart by the original reference and a durable signed query, never another POST", async () => {
    const s = await setup(); let calls = 0;
    const options = { ...s.options, transport: async () => { calls++; throw new Error("sensitive transport detail"); } };
    await expect(createWechatpayPrepayService(s.store, options).create(s.userId, s.fingerprint, s.request, s.description)).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", retryable: true });
    expect(await createWechatpayPrepayService(createPostgresWechatpayPrepayRepository(s.database), options).create(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", receipt: null });
    expect(calls).toBe(1); expect(await s.read()).toMatchObject({ status: "pending", provider_payment_id: s.reference.providerPaymentId });
    const job = (await s.database.query("update payment_query_jobs set next_attempt_at=now()-interval '3 days' where payment_id=$1::uuid returning id", [s.request.localPaymentId])).rows[0]!;
    const runner = createWechatpayQueryScheduler(s.repository, { ...s.fixture.options, timeoutMs: 5000, fetcher: async url => {
      expect(url).toContain(s.reference.outTradeNo);
      const signed = s.fixture.response(s.fixture.transaction(s.reference.outTradeNo));
      const response = new Response(signed.rawBody, { status: 200, headers: signed.headers }); Object.defineProperty(response, "url", { value: url }); return response;
    } });
    expect(await runner.processNext("prepay-recovery", 60)).toMatchObject({ jobId: job.id, status: "completed" });
    expect((await s.database.query("select payment_status from orders where id=$1::uuid", [s.orderId])).rows[0]).toEqual({ payment_status: "paid" });
    expect(calls).toBe(1);
  });
  it("treats a crash after claim but before network dispatch as reconciliation required", async () => {
    const s = await setup(), handle = createWechatpayAppOrderExchange(s.options).prepareExchange(s.request, s.description);
    expect((await s.store.begin(s.scope, handle.command)).claimed).toBe(true);
    let calls = 0;
    expect(await createWechatpayPrepayService(createPostgresWechatpayPrepayRepository(s.database), { ...s.options, transport: async () => { calls++; return s.options.transport(); } }).create(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", receipt: null });
    expect(calls).toBe(0); expect((await s.read())!.status).toBe("pending");
  });
  it("preserves unknown evidence when receipt persistence fails and does not recreate the order", async () => {
    const s = await setup(); let calls = 0;
    const options = { ...s.options, transport: async () => { calls++; return s.options.transport(); } };
    const failing = { ...s.store, save: async () => { throw new Error("storage unavailable"); } };
    await expect(createWechatpayPrepayService(failing, options).create(s.userId, s.fingerprint, s.request, s.description)).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN" });
    expect(await createWechatpayPrepayService(s.store, options).create(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", receipt: null });
    expect(calls).toBe(1); expect((await s.store.recover(s.scope))!.journal.receipt).toBeNull();
  });
  it("rejects foreign owner, key, order details, merchant and changed create context without sending", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    const before = await s.read(); let calls = 0;
    const options = { ...s.options, transport: async () => { calls++; return s.options.transport(); } }, service = createWechatpayPrepayService(s.store, options);
    for (const request of [{ ...s.request, idempotencyKey: randomUUID() }, { ...s.request, orderId: randomUUID() },
      { ...s.request, amountMinor: 1 }, { ...s.request, orderNo: "other" }, { ...s.request, expiresAt: new Date(Date.now() + 300000).toISOString() }]) {
      await expect(service.create(s.userId, s.fingerprint, request, s.description)).rejects.toThrow();
    }
    await expect(service.create(randomUUID(), s.fingerprint, s.request, s.description)).rejects.toThrow();
    await expect(service.create(s.userId, "b".repeat(64), s.request, s.description)).rejects.toThrow();
    await expect(service.create(s.userId, s.fingerprint, s.request, "Changed description")).rejects.toThrow();
    await expect(createWechatpayPrepayService(s.store, { ...options, merchantId: "1900000002" }).create(s.userId, s.fingerprint, s.request, s.description)).rejects.toThrow();
    expect(calls).toBe(0); expect(await s.read()).toEqual(before);
  });
  it("keeps receipts immutable and does not renew expired prepay evidence on recovery", async () => {
    const s = await setup(), service = createWechatpayPrepayService(s.store, s.options);
    const result = await service.create(s.userId, s.fingerprint, s.request, s.description); expect(result.receipt).not.toBeNull();
    const stored = (await s.store.recover(s.scope))!, receipt = result.receipt!;
    expect(await s.store.save(s.scope, stored.journal.token, receipt)).toEqual(stored);
    for (const changed of [{ ...receipt, prepayId: "different" }, { ...receipt, requestBodySha256: "b".repeat(64) },
      { ...receipt, reference: createWechatpayPaymentReference(s.options.merchantId, randomUUID()) },
      { ...receipt, expiresAt: new Date(Date.parse(receipt.expiresAt) + 1000).toISOString() }]) {
      await expect(s.store.save(s.scope, stored.journal.token, changed)).rejects.toThrow();
    }
    await expect(s.store.save(s.scope, randomUUID(), receipt)).rejects.toThrow();
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(receipt.expiresAt) + 1);
    try { expect(await service.create(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", receipt: null }); }
    finally { clock.mockRestore(); }
    expect((await s.store.recover(s.scope))!.journal).toEqual(stored.journal);
  });
  it("accepts a success notification before the prepay response without reverting settlement or offering an SDK action", async () => {
    const s = await setup(), notification = createWechatpayNotificationFixture(), verifier = createWechatpayPaymentFactVerifier(notification.options);
    const result = await createWechatpayPrepayService(s.store, { ...s.options, transport: async () => {
      expect(await s.repository.applyProviderFact(verifier.verifyWebhook(notification.request({ outTradeNo: s.reference.outTradeNo, eventId: s.request.localPaymentId })))).toMatchObject({ applied: true, outcome: "succeeded" });
      return s.options.transport();
    } }).create(s.userId, s.fingerprint, s.request, s.description);
    expect(result).toEqual({ status: "reconciliation_required", receipt: null });
    expect(await s.read()).toMatchObject({ status: "succeeded", client_action: {} });
    expect((await s.store.recover(s.scope))!.journal.receipt).toMatchObject({ prepayId: "synthetic-prepay" });
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]!.status).not.toBe("pending_payment");
  });
  it("rejects expired or already bound attempts before creating a dispatch journal", async () => {
    const s = await setup(); let calls = 0;
    const service = createWechatpayPrepayService(s.store, { ...s.options, transport: async () => { calls++; return s.options.transport(); } });
    await s.repository.completeIntent(s.userId, s.request.localPaymentId, s.request.idempotencyKey, s.fingerprint,
      { provider: "wechatpay", providerPaymentId: s.reference.providerPaymentId, clientAction: {}, expiresAt: s.request.expiresAt });
    await expect(service.create(s.userId, s.fingerprint, s.request, s.description)).rejects.toThrow();
    expect(calls).toBe(0); expect(await s.store.recover(s.scope)).toBeNull();
    const expired = await setup(); await expired.database.query("update orders set payment_due_at=now()-interval '1 minute' where id=$1::uuid", [expired.orderId]);
    await expect(createWechatpayPrepayService(expired.store, expired.options).create(expired.userId, expired.fingerprint, expired.request, expired.description)).rejects.toThrow();
    expect((await expired.read())!.provider_payment_id).toBeNull();
  });
}
