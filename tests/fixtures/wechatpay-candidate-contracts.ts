import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { PaymentRepository } from "../../server/context/payment.ts";
import type { Database } from "../../server/core/database.ts";
import { createPostgresWechatpayPrepayRepository } from "../../server/storage/postgres/wechatpay-prepay-repository.ts";
import { createWechatpayPaymentCandidate, type WechatpayPaymentCandidate } from "../../server/orchestration/wechatpay-payment-candidate.ts";
import { createWechatpayPaymentCandidateRoutes } from "../../server/api/routes/wechatpay-payment-candidate-routes.ts";
import { createMobileApiClient } from "../../apps/mobile/src/platform/network/apiClient.ts";
import { createPaymentConfirmationController } from "../../apps/mobile/src/shared/payments/paymentConfirmationController.ts";
import { createWechatpayCandidateFixture } from "./wechatpay-candidate.ts";

/** Real route objects and mobile decoding, with in-process HTTP and a synthetic authenticated principal. */
function mobile(candidate: WechatpayPaymentCandidate, principal: IdentityPrincipal) {
  const calls: { path: string; method: string }[] = [], bodies = new WeakMap<IncomingMessage, unknown>();
  let status = 200, payload: unknown;
  const route = createWechatpayPaymentCandidateRoutes({ candidate, async authenticate(req) {
    if (req.headers.authorization !== "Bearer synthetic-candidate-token") throw Object.assign(new Error("Synthetic auth required"), { statusCode: 401 });
    return principal;
  }, async readJsonBody(req) { return bodies.get(req); }, send(_res, code, value) { status = code; payload = value; } });
  const binding = "synthetic-candidate-mobile-session";
  const client = createMobileApiClient({ configuration: { status: "configured", baseUrl: "https://synthetic.example.test", timeoutMs: 5000 }, metadata: { platform: "ios", version: "synthetic" },
    sessionProvider: { async readAccessSession() { return { accessToken: "synthetic-candidate-token", sessionBinding: binding }; }, async recoverAccessSession() { throw new Error("Unexpected authentication recovery"); } },
    async fetchImplementation(input, init) {
      const url = new URL(String(input)), req = new IncomingMessage(new Socket()), res = new ServerResponse(req);
      req.method = init?.method ?? "GET"; req.headers = Object.fromEntries(new Headers(init?.headers));
      if (typeof init?.body === "string") { bodies.set(req, JSON.parse(init.body)); req.push(Buffer.from(init.body)); } req.push(null);
      calls.push({ path: url.pathname, method: req.method }); status = 200; payload = undefined;
      try { if (!await route({ req, res, url })) { status = 404; payload = { code: "NOT_FOUND", message: "Synthetic missing route" }; } }
      catch (error) { const failure = error as Error & { statusCode?: number; code?: string; retryable?: boolean }; status = failure.statusCode ?? 500; payload = { code: failure.code ?? "SYNTHETIC_ERROR", message: "Synthetic route failure", retryable: failure.retryable }; }
      finally { req.destroy(); }
      const headers = Object.fromEntries(Object.entries(res.getHeaders()).map(([key, value]) => [key, String(value)]));
      expect(headers["cache-control"]).toBe("no-store, private");
      return new Response(JSON.stringify(payload), { status, headers });
    },
  });
  return { client, calls, binding };
}

export function registerWechatpayCandidateContracts(
  context: () => { database: Database; repository: PaymentRepository; userId: string },
  order: () => Promise<{ orderId: string; fulfillmentId: string }>,
) {
  async function setup() {
    const { database, repository, userId } = context(), target = await order(), fixture = createWechatpayCandidateFixture();
    const profile = (await database.query<{ identity_subject: string; identity_issuer: string; email: string | null; display_name: string; avatar_url: string | null }>("select identity_subject,identity_issuer,email,display_name,avatar_url from profiles where id=$1::uuid", [userId])).rows[0]!;
    const principal: IdentityPrincipal = { accountId: userId, subject: profile.identity_subject, issuer: profile.identity_issuer, email: profile.email, displayName: profile.display_name, avatarUrl: profile.avatar_url, role: "consumer", assuranceLevel: "aal1", authenticationMethods: [] };
    const candidate = createWechatpayPaymentCandidate(repository, createPostgresWechatpayPrepayRepository(database), fixture.options);
    return { database, repository, userId, ...target, fixture, principal, candidate };
  }
  it("connects the real mobile controller through candidate routes, durable prepay, APP action and authoritative query", async () => {
    const s = await setup(), app = mobile(s.candidate, s.principal), launches: unknown[] = [];
    const controller = createPaymentConfirmationController({ client: app.client, orderId: s.orderId, sessionBinding: app.binding, currentSessionBinding: () => app.binding,
      maximumPolls: 0, wechatpay: { appId: s.fixture.options.appId, merchantId: s.fixture.options.merchantId },
      adapter: { availability: () => ({ status: "available" }), async launch() { throw new Error("Unexpected reference-only launch"); }, async launchWechatpay(input) { launches.push(input); return { status: "returned" }; } } });
    expect(await controller.begin("wechatpay")).toBe("settled"); expect(launches).toHaveLength(1);
    expect(controller.getState().authority?.order.paymentStatus).toBe("paid");
    expect(s.fixture.calls.map(item => item.method)).toEqual(["POST", "GET"]);
    expect(app.calls.filter(item => item.path.endsWith("/app-action"))).toHaveLength(1);
    const reference = controller.getRecoveryReference()!;
    expect(JSON.stringify(reference)).not.toContain("prepay");
    expect(await s.candidate.actions.read(s.principal, s.orderId, reference.intent.idempotencyKey)).toEqual({ status: "reconciliation_required", action: null });
    const stored = (await s.database.query("select status,client_action,metadata from payments where order_id=$1::uuid", [s.orderId])).rows[0]!;
    expect(stored.status).toBe("succeeded"); expect(stored.client_action).toEqual({});
    expect(stored.metadata).toHaveProperty("wechatpay_prepay.receipt.prepayId", "synthetic-candidate-prepay"); controller.dispose();
  });
  it("recovers an unknown dispatch across candidate instances without another channel POST", async () => {
    const s = await setup(), key = randomUUID(); s.fixture.losePost();
    await expect(s.candidate.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, key)).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN" });
    const restart = createWechatpayPaymentCandidate(s.repository, createPostgresWechatpayPrepayRepository(s.database), s.fixture.options);
    const replay = await restart.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, key);
    expect(replay).toMatchObject({ status: 200, replayed: true }); expect(replay.item.order.paymentStatus).toBe("unpaid");
    expect(await restart.actions.read(s.principal, s.orderId, key)).toEqual({ status: "reconciliation_required", action: null });
    expect(s.fixture.calls.filter(item => item.method === "POST")).toHaveLength(1);
    const attempt = replay.item.attempts[0]!;
    await s.database.query("update payment_query_jobs set next_attempt_at=now()-interval '4 days' where payment_id=$1::uuid", [attempt.id]);
    expect(await restart.scheduler.processNext("synthetic-candidate-restart")).toMatchObject({ claimed: true, status: "completed", outcome: "succeeded" });
    expect((await restart.service.authority(s.principal, s.orderId)).order.paymentStatus).toBe("paid");
    expect(s.fixture.calls.map(item => item.method)).toEqual(["POST", "GET"]);
  });
  it("receives authenticated candidate notifications through the route without user authentication and preserves replay idempotency", async () => {
    const s = await setup(), key = randomUUID(), created = await s.candidate.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, key);
    const notification = s.fixture.notification(created.item.attempts[0]!.id.replaceAll("-", ""));
    const app = mobile(s.candidate, s.principal), endpoint = "/api/payments/provider-events/wechatpay";
    const first = await app.client.request(endpoint, { method: "POST", auth: "none", body: JSON.parse(notification.rawBody.toString()), headers: Object.fromEntries(Object.entries(notification.headers).map(([k, v]) => [k, String(v)])), replayPolicy: "never" });
    expect(first).toMatchObject({ applied: true, replayed: false, outcome: "succeeded" });
    expect(await app.client.request(endpoint, { method: "POST", auth: "none", body: JSON.parse(notification.rawBody.toString()), headers: Object.fromEntries(Object.entries(notification.headers).map(([k, v]) => [k, String(v)])), replayPolicy: "never" })).toMatchObject({ applied: false, replayed: true });
    expect((await s.candidate.service.authority(s.principal, s.orderId)).order.paymentStatus).toBe("paid");
    expect(await s.candidate.actions.read(s.principal, s.orderId, key)).toEqual({ status: "reconciliation_required", action: null });
  });
  it("candidate creation rechecks journal context despite an existing reference and rejects foreign ownership", async () => {
    const s = await setup(), key = randomUUID(); await s.candidate.service.createIntent(s.principal, s.orderId, { provider: "wechatpay", amountMinor: 1 }, key);
    const changed = createWechatpayPaymentCandidate(s.repository, createPostgresWechatpayPrepayRepository(s.database), { ...s.fixture.options, describeOrder: () => "Changed description" });
    await expect(changed.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, key)).rejects.toMatchObject({ code: "WECHATPAY_PREPAY_CONFLICT" });
    const stranger = { ...s.principal, accountId: randomUUID(), subject: randomUUID() };
    await expect(s.candidate.service.createIntent(stranger, s.orderId, { provider: "wechatpay" }, randomUUID())).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" });
    await expect(s.candidate.actions.read(stranger, s.orderId, key)).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
    expect(s.fixture.calls).toHaveLength(1); expect(JSON.parse(s.fixture.calls[0]!.body!).amount.total).toBe(10000);
  });
  it("two candidate instances racing the same key share one durable attempt and one provider dispatch", async () => {
    const s = await setup(), key = randomUUID(), other = createWechatpayPaymentCandidate(s.repository, createPostgresWechatpayPrepayRepository(s.database), s.fixture.options);
    const results = await Promise.all([s.candidate.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, key), other.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, key)]);
    expect(results.map(item => item.status).sort()).toEqual([200, 201]); expect(s.fixture.calls).toHaveLength(1);
    expect(results[0]!.item.attempts[0]!.id).toBe(results[1]!.item.attempts[0]!.id);
    expect((await other.actions.read(s.principal, s.orderId, key)).status).toBe("ready");
  });
}
