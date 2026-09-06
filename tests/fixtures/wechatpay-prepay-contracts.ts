import { createHash, randomUUID, verify } from "node:crypto";
import { expect, it, vi } from "vitest";
import { paymentFingerprint, type PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresWechatpayPrepayRepository } from "../../server/storage/postgres/wechatpay-prepay-repository.ts";
import { createWechatpayPrepayService } from "../../server/orchestration/wechatpay-prepay-service.ts";
import { createWechatpayAppActionService } from "../../server/orchestration/wechatpay-app-action-service.ts";
import { createWechatpayAppActionReader } from "../../server/orchestration/wechatpay-app-action-reader.ts";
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
  it("rebuilds candidate action reads from the real owned key and authoritative order without client amounts", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    const reader = createWechatpayAppActionReader(s.repository, createWechatpayAppActionService(s.store, s.options), () => s.description);
    const principal = { accountId: s.userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
    const result = await reader.read(principal, s.orderId, s.request.idempotencyKey);
    expect(result).toMatchObject({ status: "ready", action: { localPaymentId: s.request.localPaymentId, orderId: s.orderId, providerPaymentId: s.reference.providerPaymentId } });
    await expect(reader.read({ ...principal, accountId: randomUUID() }, s.orderId, s.request.idempotencyKey)).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
    await expect(reader.read(principal, s.orderId, randomUUID())).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
  });
  it("refuses candidate action reads when the server description policy no longer matches creation", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    const principal = { accountId: s.userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
    const reader = createWechatpayAppActionReader(s.repository, createWechatpayAppActionService(s.store, s.options), () => "Changed description");
    await expect(reader.read(principal, s.orderId, s.request.idempotencyKey)).rejects.toMatchObject({ code: "WECHATPAY_PREPAY_CONFLICT" });
    expect((await s.read())!.client_action).toEqual({});
  });
  it("reads a fresh independently verified APP action from durable evidence without persisting SDK credentials", async () => {
    const s = await setup();
    await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    const before = await s.read(), stored = (await s.store.recover(s.scope))!.journal;
    const read = () => createWechatpayAppActionService(createPostgresWechatpayPrepayRepository(s.database), s.options).read(s.userId, s.fingerprint, s.request, s.description);
    const first = await read(), second = await read();
    expect(first.status).toBe("ready"); expect(second.status).toBe("ready");
    if (first.status !== "ready" || second.status !== "ready") throw new Error("Expected a ready action");
    const p = first.action.parameters;
    expect(verify("RSA-SHA256", Buffer.from(`${p.appId}\n${p.timeStamp}\n${p.nonceStr}\n${p.prepayId}\n`), s.fixture.merchantPublicKey, Buffer.from(p.sign, "base64"))).toBe(true);
    expect(p.prepayId).toBe(stored.receipt!.prepayId); expect(p.nonceStr).not.toBe(second.action.parameters.nonceStr);
    expect(Date.parse(first.action.expiresAt)).toBeLessThanOrEqual(Date.parse(stored.receipt!.expiresAt));
    expect(await s.read()).toEqual(before); expect((await s.read())!.client_action).toEqual({});
    expect((await s.store.recover(s.scope))!.journal).toEqual(stored);
  });
  it("does not issue an APP action for absent or uncertain prepay receipts", async () => {
    const s = await setup(), nonce = vi.fn(() => "1".repeat(32)), service = createWechatpayAppActionService(s.store, { ...s.options, nonce });
    expect(await service.read(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", action: null });
    const handle = createWechatpayAppOrderExchange(s.options).prepareExchange(s.request, s.description);
    await s.store.begin(s.scope, handle.command);
    expect(await service.read(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", action: null });
    expect(nonce).not.toHaveBeenCalled(); expect((await s.store.recover(s.scope))!.journal.receipt).toBeNull();
  });
  it("checks owner, original key, amount and AppID context before any APP signing callback", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    const nonce = vi.fn(() => "1".repeat(32)), service = createWechatpayAppActionService(s.store, { ...s.options, nonce });
    await expect(service.read(randomUUID(), s.fingerprint, s.request, s.description)).rejects.toThrow();
    await expect(service.read(s.userId, s.fingerprint, { ...s.request, idempotencyKey: randomUUID() }, s.description)).rejects.toThrow();
    await expect(service.read(s.userId, s.fingerprint, { ...s.request, amountMinor: 1 }, s.description)).rejects.toThrow();
    await expect(service.read(s.userId, s.fingerprint, s.request, "Changed description")).rejects.toThrow();
    await expect(createWechatpayAppActionService(s.store, { ...s.options, nonce, appId: "wxOtherApp" }).read(s.userId, s.fingerprint, s.request, s.description)).rejects.toThrow();
    expect(nonce).not.toHaveBeenCalled();
  });
  it("withholds APP parameters after authenticated payment and after the original deadline", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    const notification = createWechatpayNotificationFixture(), verifier = createWechatpayPaymentFactVerifier(notification.options);
    await s.repository.applyProviderFact(verifier.verifyWebhook(notification.request({ outTradeNo: s.reference.outTradeNo, eventId: s.request.localPaymentId })));
    expect(await createWechatpayAppActionService(s.store, s.options).read(s.userId, s.fingerprint, s.request, s.description)).toEqual({ status: "reconciliation_required", action: null });
    const expired = await setup(); await createWechatpayPrepayService(expired.store, expired.options).create(expired.userId, expired.fingerprint, expired.request, expired.description);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse(expired.request.expiresAt!) + 1);
    try { expect(await createWechatpayAppActionService(expired.store, expired.options).read(expired.userId, expired.fingerprint, expired.request, expired.description)).toEqual({ status: "reconciliation_required", action: null }); }
    finally { clock.mockRestore(); }
  });
  it("waits for current authority locks and refuses signing when a pending attempt becomes failed", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    let announce!: () => void, release!: () => void;
    const acquired = new Promise<void>(resolve => { announce = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
    const updating = s.database.run(async tx => {
      await tx.query("select id from payments where id=$1::uuid for update", [s.request.localPaymentId]);
      await tx.query("select id from orders where id=$1::uuid for update", [s.orderId]);
      announce(); await released;
      await tx.query("update payments set status='failed' where id=$1::uuid", [s.request.localPaymentId]);
    });
    await acquired;
    const nonce = vi.fn(() => "1".repeat(32)), reading = createWechatpayAppActionService(s.store, { ...s.options, nonce }).read(s.userId, s.fingerprint, s.request, s.description);
    release(); await updating;
    expect(await reading).toEqual({ status: "reconciliation_required", action: null }); expect(nonce).not.toHaveBeenCalled();
  });
  it("rejects a journal receipt substituted from another attempt before producing APP credentials", async () => {
    const s = await setup(); await createWechatpayPrepayService(s.store, s.options).create(s.userId, s.fingerprint, s.request, s.description);
    await s.database.query("update payments set metadata=jsonb_set(metadata,'{wechatpay_prepay,receipt,request,localPaymentId}',to_jsonb($2::text)) where id=$1::uuid", [s.request.localPaymentId, randomUUID()]);
    const nonce = vi.fn(() => "1".repeat(32));
    await expect(createWechatpayAppActionService(s.store, { ...s.options, nonce }).read(s.userId, s.fingerprint, s.request, s.description)).rejects.toMatchObject({ code: "WECHATPAY_PREPAY_CONFLICT" });
    expect(nonce).not.toHaveBeenCalled();
  });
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
