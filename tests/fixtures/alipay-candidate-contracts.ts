import { createPaymentConfirmationController } from "../../apps/mobile/src/shared/payments/paymentConfirmationController.ts";
import type { PhysicalPaymentLaunch, PhysicalPaymentReturn } from "../../apps/mobile/src/platform/payments/physicalPaymentAdapter.ts";
import type { AlipayAppAction } from "../../apps/mobile/src/platform/payments/alipayAppAction.ts";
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
  try { expect(await route({ req, res, url: new URL(path, "https://candidate.example.test") })).toBe(true); expect(res.getHeader("Cache-Control")).toBe("no-store, private"); return { status: res.statusCode, payload: payload ?? end.mock.calls[0]?.[0], contentType: res.getHeader("Content-Type"), ...(res.hasHeader("X-Idempotency-Key") ? { receipt: { "X-Idempotency-Key": String(res.getHeader("X-Idempotency-Key")), "X-Idempotency-Replayed": String(res.getHeader("X-Idempotency-Replayed")) } } : {}) }; }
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
  async function mobile(s: Awaited<ReturnType<typeof setup>>, behavior: { hold?: boolean; loseReceipt?: boolean; switchOnAction?: boolean; returned?: "returned" | "cancelled" | "unknown" } = {}) {
    let session: string | null = "synthetic-complete-alipay-session", candidate = s.candidate, lost = false;
    const binding = session, requests: { path: string; method: string; key: string | null }[] = [], snapshots: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const launch = vi.fn(async (input: PhysicalPaymentLaunch & { provider: "alipay"; action: AlipayAppAction }): Promise<PhysicalPaymentReturn> => {
      expect(input.action.orderId).toBe(s.orderId);
      if (behavior.hold) await gate; return { status: behavior.returned ?? "returned" };
    });
    const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://candidate.example.test", timeoutMs: 5000 }, metadata: { platform: "ios", version: "synthetic" },
      sessionProvider: { async readAccessSession() { return session ? { accessToken: "synthetic", sessionBinding: session } : null; }, async recoverAccessSession() { throw new Error("Unexpected recovery"); } },
      async fetchImplementation(url, init) {
        const path = new URL(String(url)).pathname, method = init?.method ?? "GET", headers = new Headers(init?.headers), key = headers.get("idempotency-key");
        requests.push({ path, method, key });
        const result = await call(candidate, s.principal, path, method, init?.body ? JSON.parse(String(init.body)) : undefined, Object.fromEntries(headers));
        if (behavior.loseReceipt && !lost && method === "POST" && path.endsWith("/payment-intents")) { lost = true; throw new TypeError("Synthetic response lost after commit"); }
        if (behavior.switchOnAction && path.endsWith("/alipay-app-action")) session = "synthetic-other-account-session";
        return new Response(JSON.stringify(result.payload), { status: result.status, headers: { "content-type": "application/json", ...result.receipt } });
      } });
    const make = () => createPaymentConfirmationController({ client, orderId: s.orderId, sessionBinding: binding, currentSessionBinding: () => session,
      alipay: s.fixture.options, adapter: { availability: () => ({ status: "available" }), launch: async () => { throw new Error("Reference-only dispatch forbidden"); }, launchAlipay: launch }, maximumPolls: 0, nativeReturnTimeoutMs: 10000 });
    let controller = make(); controller.subscribe(() => snapshots.push(JSON.stringify(controller.getState())));
    return { get controller() { return controller; }, requests, snapshots, launch, release,
      restart() { const recovery = controller.getRecoveryReference(); controller.dispose(); candidate = s.fresh(); controller = make(); return recovery; },
      count: (suffix: string) => requests.filter(item => item.path.endsWith(suffix)).length };
  }
  it("Alipay complete mobile candidate dispatches original journal bytes once and settles only after authoritative query", async () => {
    const s = await setup(), m = await mobile(s, { hold: true, returned: "cancelled" }), run = m.controller.begin("alipay");
    await vi.waitFor(() => expect(m.launch).toHaveBeenCalledTimes(1));
    expect(await m.controller.begin("alipay")).toBe("blocked"); expect(m.controller.getState().authority?.order.paymentStatus).toBe("unpaid");
    const input = m.launch.mock.calls[0]![0], original = await s.candidate.actions.read(s.principal, s.orderId, input.action.idempotencyKey);
    expect(input.action).toEqual(original.action); expect(JSON.stringify(m.snapshots)).not.toContain("orderString");
    m.release(); expect(await run).toBe("settled"); expect(m.controller.getState().lastReturn).toBe("cancelled");
    expect(m.count("/payment-intents")).toBe(1); expect(m.count("/refresh")).toBe(1); expect(s.fixture.calls).toHaveLength(1);
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]?.status).toBe("paid"); m.controller.dispose();
  });
  it("Alipay complete mobile cancellation plus pending query never confirms payment or fulfillment", async () => {
    const s = await setup(); s.fixture.setState("WAIT_BUYER_PAY"); const m = await mobile(s, { returned: "cancelled" });
    expect(await m.controller.begin("alipay")).toBe("paused"); expect(m.controller.getState().authority?.order.paymentStatus).toBe("unpaid");
    expect(m.launch).toHaveBeenCalledTimes(1); expect(m.count("/refresh")).toBe(1); expect(await m.controller.begin("wechatpay")).toBe("blocked");
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]?.status).toBe("pending_payment"); m.controller.dispose();
  });
  it("Alipay complete mobile lost creation receipt retries the durable original key and creates one payment", async () => {
    const s = await setup(), m = await mobile(s, { loseReceipt: true });
    expect(await m.controller.begin("alipay")).toBe("paused"); expect(m.launch).not.toHaveBeenCalled(); const key = m.controller.getRecoveryReference()!.intent.idempotencyKey;
    const before = await s.candidate.actions.read(s.principal, s.orderId, key); expect(before.status).toBe("ready");
    expect(await m.controller.retryUnconfirmed()).toBe("settled"); expect(m.launch.mock.calls[0]![0].action).toEqual(before.action);
    expect(m.requests.filter(item => item.path.endsWith("/payment-intents")).map(item => item.key)).toEqual([key, key]);
    expect((await s.repository.authority(s.userId, s.orderId))?.attempts).toHaveLength(1); m.controller.dispose();
  });
  it("Alipay complete mobile and candidate restart restore reference-only reads before explicit query", async () => {
    const s = await setup(); s.fixture.setState("WAIT_BUYER_PAY"); const m = await mobile(s, { returned: "unknown" });
    expect(await m.controller.begin("alipay")).toBe("paused"); const recovery = m.restart()!, before = m.requests.length;
    expect(JSON.stringify(recovery)).not.toContain("orderString"); expect(await m.controller.restore(recovery)).toBe("paused");
    expect(m.requests.slice(before).every(item => item.method === "GET")).toBe(true); expect(m.launch).toHaveBeenCalledTimes(1);
    s.fixture.setState("TRADE_SUCCESS"); expect(await m.controller.checkProvider()).toBe("settled"); expect(m.count("/payment-intents")).toBe(1); m.controller.dispose();
  });
  it("Alipay complete mobile foreground after actual handoff queries once and ignores the late callback", async () => {
    const s = await setup(), m = await mobile(s, { hold: true }), run = m.controller.begin("alipay"); await vi.waitFor(() => expect(m.launch).toHaveBeenCalledTimes(1));
    m.controller.setAppActive(false); expect(await run).toBe("discarded"); expect(m.count("/refresh")).toBe(0);
    m.controller.setAppActive(true); m.controller.setAppActive(true); await vi.waitFor(() => expect(m.controller.getState().phase).toBe("settled"));
    m.release(); await Promise.resolve(); expect(m.count("/refresh")).toBe(1); expect(m.count("/payment-intents")).toBe(1); expect(m.launch).toHaveBeenCalledTimes(1); m.controller.dispose();
  });
  it("Alipay complete mobile session change after durable action read prevents native handoff and query", async () => {
    const s = await setup(), m = await mobile(s, { switchOnAction: true }); expect(await m.controller.begin("alipay")).toBe("discarded");
    expect(m.launch).not.toHaveBeenCalled(); expect(m.count("/refresh")).toBe(0); expect(m.controller.getRecoveryReference()).toBeNull();
    expect((await s.repository.authority(s.userId, s.orderId))?.order.paymentStatus).toBe("unpaid"); m.controller.dispose();
  });
  it("Alipay complete mobile authentic wrong amount surfaces anomaly without fulfilling", async () => {
    const s = await setup(); s.fixture.setAmount("99.99"); const m = await mobile(s);
    expect(await m.controller.begin("alipay")).toBe("paused"); expect(m.controller.getState().authority?.order).toMatchObject({ paymentStatus: "unpaid", paymentAnomaly: "amount_mismatch" });
    expect((await s.database.query("select status from order_fulfillments where id=$1::uuid", [s.fulfillmentId])).rows[0]?.status).toBe("pending_payment"); m.controller.dispose();
  });
  it("Alipay complete mobile callback race settles once and stops exposing cashier credentials", async () => {
    const s = await setup(), m = await mobile(s, { hold: true }), run = m.controller.begin("alipay"); await vi.waitFor(() => expect(m.launch).toHaveBeenCalledTimes(1));
    const input = m.launch.mock.calls[0]![0], notification = s.fixture.notification(input.action.localPaymentId.replaceAll("-", ""));
    for (const instance of [s.candidate, s.fresh()]) expect((await call(instance, s.principal, "/api/payments/provider-events/alipay", "POST", notification.rawBody, notification.headers)).payload).toBe("success");
    m.release(); expect(await run).toBe("settled"); expect(await s.candidate.actions.read(s.principal, s.orderId, input.action.idempotencyKey)).toEqual({ status: "reconciliation_required", action: null });
    expect((await s.database.query("select count(*)::text as count from commerce_outbox where event_key=$1", [`payment.confirmed:${input.action.localPaymentId}`])).rows[0]?.count).toBe("1");
    expect(JSON.stringify({ snapshots: m.snapshots, recovery: m.controller.getRecoveryReference() })).not.toContain(input.action.parameters.orderString); m.controller.dispose();
  });
}
