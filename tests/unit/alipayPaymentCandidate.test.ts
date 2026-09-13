// @vitest-environment node
import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { expect, it, vi } from "vitest";
import type { PaymentAttempt, PaymentAuthority, PaymentRepository } from "../../server/context/payment.ts";
import type { AlipayOrderRecovery, AlipayOrderRepository } from "../../server/context/alipay-order.ts";
import { createAlipayPaymentCandidate } from "../../server/orchestration/alipay-payment-candidate.ts";
import { createAlipayPaymentCandidateRoutes } from "../../server/api/routes/alipay-payment-candidate-routes.ts";
import { createAlipayCandidateFixture } from "../fixtures/alipay-candidate.ts";

function setup() {
  const fixture = createAlipayCandidateFixture(), userId = randomUUID(), orderId = randomUUID(), key = randomUUID();
  const principal = { accountId: userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
  let attempt: PaymentAttempt = { id: randomUUID(), orderId, provider: "alipay", providerPaymentId: null, amountMinor: 10000, currency: "CNY", status: "pending", clientAction: {}, providerExpiresAt: null, failureCode: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const order: PaymentAuthority["order"] = { id: orderId, orderNo: "SYNTHETIC-CANDIDATE", status: "pending_payment", paymentStatus: "unpaid", totalMinor: 10000, currency: "CNY", paymentDueAt: new Date(Date.now() + 1800000).toISOString(), paymentAnomaly: null };
  let recovery: AlipayOrderRecovery = { status: "reconciliation_required", command: null, replayed: false }, reserved = false;
  const repository = {
    ensurePrincipal: vi.fn(), reserveIntent: vi.fn<PaymentRepository["reserveIntent"]>(async () => { const created = !reserved; reserved = true; return { attempt, order, created }; }),
    authority: vi.fn(async () => ({ order, attempts: reserved ? [attempt] : [], hasMoreAttempts: false })), intentByIdempotencyKey: vi.fn(async () => attempt), latestQueryable: vi.fn<PaymentRepository["latestQueryable"]>(async () => attempt),
    completeIntent: vi.fn(), failIntent: vi.fn(), applyProviderFact: vi.fn<PaymentRepository["applyProviderFact"]>(async () => ({ applied: true, replayed: false, outcome: "succeeded", orderId })),
    listAnomalies: vi.fn(), anomalySummary: vi.fn(), anomalyDetail: vi.fn(), listOrphanedFacts: vi.fn(), listQueryBacklog: vi.fn(), listQueryJobs: vi.fn(), claimQueryJob: vi.fn(), completeQueryJob: vi.fn(), failQueryJob: vi.fn(), paymentOperationsSummary: vi.fn(),
  } satisfies PaymentRepository;
  const store = { recover: vi.fn<AlipayOrderRepository["recover"]>(async () => recovery), prepare: vi.fn<AlipayOrderRepository["prepare"]>(async (_scope, issue) => {
    if (recovery.status === "ready") return { ...recovery, replayed: true };
    const command = await issue(Date.now()); recovery = { status: "ready", command, replayed: false }; attempt = { ...attempt, providerPaymentId: command.reference.providerPaymentId, providerExpiresAt: command.effectiveExpiresAt }; return recovery;
  }) };
  const candidate = createAlipayPaymentCandidate(repository, store, fixture.options);
  const create = () => candidate.service.createIntent(principal, orderId, { provider: "alipay", amountMinor: 1, subject: "untrusted" }, key);
  return { fixture, principal, userId, orderId, key, repository, store, candidate, create, setOrder: (patch: Partial<PaymentAuthority["order"]>) => { Object.assign(order, patch); }, setAttempt: (patch: Partial<PaymentAttempt>) => { attempt = { ...attempt, ...patch }; } };
}
it.each(["paid", "refunding", "refunded"] as const)("Alipay return query resolves already %s authority after notification removes the query target", async paymentStatus => {
  const s = setup(); s.repository.latestQueryable.mockResolvedValue(null); s.setOrder({ paymentStatus });
  expect(await s.candidate.service.refresh(s.principal, s.orderId)).toMatchObject({ order: { paymentStatus } });
  expect(s.repository.authority).toHaveBeenCalledWith(s.userId, s.orderId); expect(s.fixture.calls).toEqual([]);
});
it("Alipay missing query target on an unpaid order remains an explicit error", async () => {
  const s = setup(); s.repository.latestQueryable.mockResolvedValue(null);
  await expect(s.candidate.service.refresh(s.principal, s.orderId)).rejects.toMatchObject({ code: "PAYMENT_QUERY_TARGET_NOT_FOUND" });
});
it("Alipay return query does not conceal provider or persistence errors behind an older paid fact", async () => {
  const s = setup(); s.setOrder({ paymentStatus: "paid" }); s.repository.latestQueryable.mockRejectedValue(new Error("synthetic unavailable"));
  await expect(s.candidate.service.refresh(s.principal, s.orderId)).rejects.toThrow("synthetic unavailable"); expect(s.repository.authority).not.toHaveBeenCalled();
});
it("Alipay candidate construction performs no IO and starts no worker", () => {
  const s = setup(); expect(s.fixture.calls).toEqual([]); expect(s.repository.reserveIntent).not.toHaveBeenCalled(); expect(s.repository.claimQueryJob).not.toHaveBeenCalled();
});
it("Alipay candidate creates owned idempotent intents without channel creation or public cashier data", async () => {
  const s = setup(), first = await s.create(); expect(first).toMatchObject({ status: 201, replayed: false }); expect(await s.create()).toMatchObject({ status: 200, replayed: true });
  const result = await s.candidate.actions.read(s.principal, s.orderId, s.key); expect(result.status).toBe("ready");
  const fields = new URLSearchParams(result.action!.parameters.orderString); expect(JSON.parse(fields.get("biz_content")!)).toMatchObject({ total_amount: "100.00", subject: "Synthetic physical order" });
  expect(s.fixture.calls).toEqual([]); expect(JSON.stringify(first)).not.toContain(result.action!.parameters.orderString); expect(first.item.attempts[0]!.clientAction).toEqual({});
  expect(s.repository.completeIntent).not.toHaveBeenCalled(); expect(s.repository.failIntent).not.toHaveBeenCalled();
});
it("Alipay storage uncertainty propagates without marking the attempt failed", async () => {
  const s = setup(); s.store.prepare.mockRejectedValue(new Error("synthetic storage unavailable")); await expect(s.create()).rejects.toThrow("storage unavailable"); expect(s.repository.failIntent).not.toHaveBeenCalled(); expect(s.fixture.calls).toEqual([]);
});
it("Alipay retry after lost commit response recovers the original local intent", async () => {
  const s = setup(), prepare = s.store.prepare.getMockImplementation()!;
  s.store.prepare.mockImplementationOnce(async (...args) => { await prepare(...args); throw new Error("synthetic response lost"); });
  await expect(s.create()).rejects.toThrow("response lost"); const before = await s.candidate.actions.read(s.principal, s.orderId, s.key);
  expect(await s.create()).toMatchObject({ status: 200, replayed: true }); expect(await s.candidate.actions.read(s.principal, s.orderId, s.key)).toEqual(before); expect(s.repository.failIntent).not.toHaveBeenCalled();
});
it("Alipay candidate rejects another provider before principal writes", async () => {
  const s = setup(); await expect(s.candidate.service.createIntent(s.principal, s.orderId, { provider: "wechatpay" }, s.key)).rejects.toMatchObject({ code: "PAYMENT_PROVIDER_NOT_AVAILABLE" }); expect(s.repository.ensurePrincipal).not.toHaveBeenCalled();
});
it("Alipay candidate does not prepare failed or collected attempts", async () => {
  const s = setup(); s.setAttempt({ status: "failed" }); await expect(s.create()).rejects.toMatchObject({ code: "PAYMENT_INTENT_TERMINAL" });
  s.setAttempt({ status: "succeeded" }); await s.create(); expect(s.store.prepare).not.toHaveBeenCalled();
});
it("Alipay creation captures the principal before awaited account IO", async () => {
  const s = setup(); s.repository.ensurePrincipal.mockImplementation(async () => { s.principal.accountId = randomUUID(); }); await s.create(); expect(s.repository.reserveIntent.mock.calls[0]![0]).toBe(s.userId); expect(s.store.prepare.mock.calls[0]![0].userId).toBe(s.userId);
});
it("Alipay query and notification feed authenticated facts into the same payment authority", async () => {
  const s = setup(); await s.create(); await s.candidate.service.refresh(s.principal, s.orderId);
  expect(s.repository.applyProviderFact.mock.calls[0]![0]).toMatchObject({ verificationMethod: "provider_query", status: "succeeded", amountMinor: 10000 });
  const action = await s.candidate.actions.read(s.principal, s.orderId, s.key), notification = s.fixture.notification(action.action!.localPaymentId.replaceAll("-", ""));
  await s.candidate.service.webhook("alipay", notification.rawBody, notification.headers); expect(s.repository.applyProviderFact.mock.calls[1]![0]).toMatchObject({ verificationMethod: "webhook_signature", signatureVerified: true, amountMinor: 10000 });
});
it("Alipay unauthenticated notification bytes cannot reach payment facts", async () => {
  const s = setup(), notification = s.fixture.notification(randomUUID().replaceAll("-", "")); await expect(s.candidate.service.webhook("alipay", Buffer.concat([notification.rawBody, Buffer.from("tampered")]), notification.headers)).rejects.toThrow(); expect(s.repository.applyProviderFact).not.toHaveBeenCalled();
});
it("Alipay candidate requires an explicit trusted title policy", () => {
  const s = setup(); expect(() => createAlipayPaymentCandidate(s.repository, s.store, { ...s.fixture.options, describeOrder: undefined as never })).toThrow();
});

function routeSetup(body = Buffer.from("synthetic-body")) {
  const s = setup(), req = new IncomingMessage(new Socket()), res = new ServerResponse(req); req.method = "POST"; req.push(body); req.push(null);
  const webhook = vi.fn(async () => ({ accepted: true })), authenticate = vi.fn(async () => s.principal), send = vi.fn(), end = vi.spyOn(res, "end");
  const route = createAlipayPaymentCandidateRoutes({ candidate: { ...s.candidate, service: { ...s.candidate.service, webhook } }, authenticate, readJsonBody: async () => ({}), send });
  return { ...s, req, res, webhook, authenticate, send, end, route, url: new URL("https://candidate.example.test/api/payments/provider-events/alipay") };
}
it("Alipay callback sends exact plain success only after durable handling resolves", async () => {
  const s = routeSetup(); s.webhook.mockImplementation(async () => { expect(s.end).not.toHaveBeenCalled(); return { accepted: true }; });
  expect(await s.route(s)).toBe(true); expect(s.end).toHaveBeenCalledWith("success"); expect(s.res.getHeader("Content-Type")).toBe("text/plain; charset=utf-8"); expect(s.res.getHeader("Cache-Control")).toBe("no-store, private"); expect(s.send).not.toHaveBeenCalled(); expect(s.authenticate).not.toHaveBeenCalled();
});
it("Alipay callback does not acknowledge verification or persistence errors", async () => {
  const s = routeSetup(); s.webhook.mockRejectedValue(new Error("synthetic transaction failure")); await expect(s.route(s)).rejects.toThrow("transaction failure"); expect(s.end).not.toHaveBeenCalled(); expect(s.send).not.toHaveBeenCalled();
});
it.each(["empty", "oversize", "query"])("Alipay callback rejects %s before invoking the service", async field => {
  const s = routeSetup(field === "empty" ? Buffer.alloc(0) : field === "oversize" ? Buffer.alloc(65537, "x") : Buffer.from("body")); if (field === "query") s.url.search = "?amount=1";
  await expect(s.route(s)).rejects.toMatchObject({ code: "ALIPAY_NOTIFICATION_INVALID" }); expect(s.webhook).not.toHaveBeenCalled(); expect(s.end).not.toHaveBeenCalled();
});
it("Alipay callback route does not process a GET as a provider notification", async () => {
  const s = routeSetup(); s.req.method = "GET"; expect(await s.route(s)).toBe(false); expect(s.webhook).not.toHaveBeenCalled();
});
