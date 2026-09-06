import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresAlipayOrderRepository } from "../../server/storage/postgres/alipay-order-repository.ts";
import { createAlipayPaymentCandidate, type AlipayPaymentCandidate } from "../../server/orchestration/alipay-payment-candidate.ts";
import { createAlipayPaymentCandidateRoutes } from "../../server/api/routes/alipay-payment-candidate-routes.ts";
import { createAlipayCandidateFixture } from "./alipay-candidate.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPaymentRepository } from "../../apps/mobile/src/shared/payments/paymentRepository.ts";
import { createAlipayActionRepository } from "../../apps/mobile/src/shared/payments/alipayActionRepository.ts";

/** Real route composition, in-process HTTP and synthetic session authentication; no listening socket. */
async function call(candidate: AlipayPaymentCandidate, principal: IdentityPrincipal, path: string, method = "GET", body?: unknown, headers: Record<string, string | readonly string[] | undefined> = {}) {
  const req = new IncomingMessage(new Socket()), res = new ServerResponse(req), end = vi.spyOn(res, "end");
  req.method = method; req.headers = { authorization: "Bearer synthetic", ...headers };
  if (Buffer.isBuffer(body)) req.push(body); else if (body !== undefined) req.push(Buffer.from(JSON.stringify(body))); req.push(null);
  let payload: unknown;
  const route = createAlipayPaymentCandidateRoutes({ candidate, authenticate: async () => { if (req.headers.authorization !== "Bearer synthetic") throw new Error("Synthetic auth required"); return principal; }, readJsonBody: async () => body, send: (_res, code, value) => { res.statusCode = code; payload = value; } });
  try { expect(await route({ req, res, url: new URL(path, "https://candidate.example.test") })).toBe(true); expect(res.getHeader("Cache-Control")).toBe("no-store, private"); return { status: res.statusCode, payload: payload ?? end.mock.calls[0]?.[0], contentType: res.getHeader("Content-Type") }; }
  finally { req.destroy(); }
}

export function registerAlipayCandidateContracts(context: () => { database: Database; repository: PaymentRepository; userId: string }, target: () => Promise<{ orderId: string; fulfillmentId: string }>) {
  async function setup() {
    const { database, repository, userId } = context(), order = await target(), fixture = createAlipayCandidateFixture(), key = randomUUID();
    const profile = (await database.query<{ identity_subject: string; identity_issuer: string; email: string | null; display_name: string; avatar_url: string | null }>("select identity_subject,identity_issuer,email,display_name,avatar_url from profiles where id=$1::uuid", [userId])).rows[0]!;
    const principal: IdentityPrincipal = { accountId: userId, subject: profile.identity_subject, issuer: profile.identity_issuer, email: profile.email, displayName: profile.display_name, avatarUrl: profile.avatar_url, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
    const fresh = (db = database) => createAlipayPaymentCandidate(repository, createPostgresAlipayOrderRepository(db), fixture.options), candidate = fresh();
    const create = (instance = candidate) => call(instance, principal, `/api/orders/${order.orderId}/payment-intents`, "POST", { provider: "alipay", amountMinor: 1, subject: "untrusted" }, { "idempotency-key": key });
    const read = (instance = candidate) => instance.actions.read(principal, order.orderId, key);
    const due = async (paymentId: string) => (await database.query<{ id: string }>("update payment_query_jobs set next_attempt_at=now()-interval '10 days' where payment_id=$1::uuid returning id", [paymentId])).rows[0]!.id;
    return { database, repository, userId, ...order, fixture, key, principal, candidate, fresh, create, read, due };
  }
  it("Alipay candidate API creates an owned intent, reads the original signed string and confirms authoritative queried payment", async () => {
    const s = await setup(), created = await s.create(); expect(created.status).toBe(201); expect(s.fixture.calls).toEqual([]);
    const action = await s.read(); expect(action.status).toBe("ready");
    const read = await call(s.candidate, s.principal, `/api/orders/${s.orderId}/payment-intents/by-idempotency/${s.key}/alipay-app-action`); expect(read.payload).toEqual(action);
    expect(JSON.stringify(created.payload)).not.toContain(action.action!.parameters.orderString);
    expect((await call(s.candidate, s.principal, `/api/orders/${s.orderId}/payment/refresh`, "POST")).payload).toMatchObject({ order: { paymentStatus: "paid" } });
    expect(s.fixture.calls).toHaveLength(1); expect(await s.read()).toEqual({ status: "reconciliation_required", action: null });
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]?.status).toBe("paid");
  });
  it("Alipay concurrent candidate creates and a restarted instance preserve one attempt and identical cashier bytes", async () => {
    const s = await setup(), results = await Promise.all([s.create(), s.create(s.fresh())]); expect(results.map(result => result.status).sort()).toEqual([200, 201]);
    const before = await s.read(); expect((await s.create(s.fresh())).status).toBe(200); expect(await s.read(s.fresh())).toEqual(before);
    expect((await s.repository.authority(s.userId, s.orderId))?.attempts).toHaveLength(1); expect(s.fixture.calls).toEqual([]);
  });
  it("Alipay authenticated callback acknowledges exact success after durable payment and duplicate delivery fulfills once", async () => {
    const s = await setup(); await s.create(); const action = await s.read(), paymentId = action.action!.localPaymentId, notification = s.fixture.notification(paymentId.replaceAll("-", ""));
    const first = await call(s.candidate, s.principal, "/api/payments/provider-events/alipay", "POST", notification.rawBody, { ...notification.headers, authorization: undefined });
    expect(first).toEqual({ status: 200, payload: "success", contentType: "text/plain; charset=utf-8" });
    expect((await call(s.fresh(), s.principal, "/api/payments/provider-events/alipay", "POST", notification.rawBody, notification.headers)).payload).toBe("success");
    expect((await s.repository.authority(s.userId, s.orderId))?.order.paymentStatus).toBe("paid"); expect(await s.read()).toEqual({ status: "reconciliation_required", action: null });
    expect((await s.database.query("select count(*)::text as count from commerce_outbox where event_key=$1", [`payment.confirmed:${paymentId}`])).rows[0]?.count).toBe("1");
  });
  it("Alipay candidate authentic amount mismatch remains unpaid and does not fulfill", async () => {
    const s = await setup(); await s.create(); s.fixture.setAmount("99.99");
    expect((await call(s.candidate, s.principal, `/api/orders/${s.orderId}/payment/refresh`, "POST")).payload).toMatchObject({ order: { paymentStatus: "unpaid", paymentAnomaly: "amount_mismatch" } });
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]?.status).toBe("pending_payment");
  });
  it("Alipay candidate assembly retains owner, original-key and provider boundaries", async () => {
    const s = await setup(); await s.create();
    await expect(call(s.candidate, { ...s.principal, accountId: randomUUID() }, `/api/orders/${s.orderId}/payment-intents/by-idempotency/${s.key}/alipay-app-action`)).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
    await expect(s.candidate.actions.read(s.principal, s.orderId, randomUUID())).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
    await expect(s.candidate.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, randomUUID())).rejects.toMatchObject({ code: "PAYMENT_PROVIDER_NOT_AVAILABLE" });
    expect((await s.repository.authority(s.userId, s.orderId))?.attempts).toHaveLength(1);
  });
  it("Alipay candidate loss after journal commit recovers the same intent without terminal failure", async () => {
    const s = await setup(); let lost = false;
    const db: Database = { query: (sql, params) => s.database.query(sql, params), health: () => s.database.health(), close: () => s.database.close(), run: async operation => { const result = await s.database.run(operation); if (!lost) { lost = true; throw new Error("synthetic committed response lost"); } return result; } };
    await expect(s.create(s.fresh(db))).rejects.toThrow("committed response lost"); const action = await s.read(); expect(action.status).toBe("ready");
    expect((await s.create(s.fresh())).status).toBe(200); expect(await s.read()).toEqual(action); expect((await s.repository.authority(s.userId, s.orderId))?.attempts[0]?.status).toBe("pending");
  });
  it("Alipay candidate persisted scheduler survives pending and transport failure then settles in a new instance", async () => {
    const s = await setup(); await s.create(); const action = await s.read(), paymentId = action.action!.localPaymentId, jobId = await s.due(paymentId);
    s.fixture.setState("WAIT_BUYER_PAY"); expect(await s.candidate.scheduler.processNext("ali-candidate-first", 60)).toMatchObject({ jobId, status: "retry_wait", outcome: "pending" });
    s.fixture.setState("NETWORK_ERROR"); await s.due(paymentId); expect(await s.candidate.scheduler.processNext("ali-candidate-second", 60)).toMatchObject({ jobId, status: "retry_wait", errorCode: "ALIPAY_ORDER_QUERY_UNCONFIRMED" });
    s.fixture.setState("TRADE_SUCCESS"); await s.due(paymentId); expect(await s.fresh().scheduler.processNext("ali-candidate-restarted", 60)).toMatchObject({ jobId, status: "completed", outcome: "succeeded" });
    expect((await s.repository.authority(s.userId, s.orderId))?.order.paymentStatus).toBe("paid"); expect(s.fixture.calls).toHaveLength(3);
  });
  it("Alipay candidate rejects authentic query data for another original payment", async () => {
    const s = await setup(); await s.create(); s.fixture.setResponseOrder(randomUUID().replaceAll("-", ""));
    await expect(s.candidate.service.refresh(s.principal, s.orderId)).rejects.toMatchObject({ code: "ALIPAY_ORDER_QUERY_UNCONFIRMED" });
    expect((await s.repository.authority(s.userId, s.orderId))?.order.paymentStatus).toBe("unpaid");
  });
  it("Alipay real mobile reads traverse the candidate API and durable journal then withhold a settled payment", async () => {
    const s = await setup(); await s.create(); const session = "synthetic-mobile-alipay-session", paths: string[] = [];
    const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://candidate.example.test", timeoutMs: 5000 }, metadata: { platform: "ios", version: "synthetic" },
      sessionProvider: { async readAccessSession() { return { accessToken: "synthetic", sessionBinding: session }; }, async recoverAccessSession() { throw new Error("Unexpected synthetic refresh"); } },
      async fetchImplementation(url, init) {
        expect(init?.method).toBe("GET"); const path = new URL(String(url)).pathname; paths.push(path);
        const result = await call(s.candidate, s.principal, path, "GET", undefined, Object.fromEntries(new Headers(init?.headers)));
        return new Response(JSON.stringify(result.payload), { status: result.status, headers: { "content-type": "application/json" } });
      } });
    const payments = createPaymentRepository(client, session, () => session), mobile = createAlipayActionRepository(client, payments, { ...s.fixture.options, sessionBinding: session, currentSessionBinding: () => session });
    const reference = { orderId: s.orderId, idempotencyKey: s.key, provider: "alipay" };
    expect(await mobile.read(reference)).toEqual(await s.read()); expect(paths).toHaveLength(5); expect(paths.filter(path => path.endsWith("/alipay-app-action"))).toHaveLength(1);
    await s.candidate.service.refresh(s.principal, s.orderId);
    expect(await mobile.read(reference)).toEqual({ status: "reconciliation_required", action: null }); expect(paths.filter(path => path.endsWith("/alipay-app-action"))).toHaveLength(1);
  });
}
