// @vitest-environment node
import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { PaymentAttempt, PaymentAuthority, PaymentRepository } from "../../server/context/payment.ts";
import type { WechatpayPrepayRecovery, WechatpayPrepayRepository } from "../../server/context/wechatpay-prepay.ts";
import type { WechatpayAppActionRepository } from "../../server/context/wechatpay-app-action.ts";
import { createWechatpayPaymentCandidate } from "../../server/orchestration/wechatpay-payment-candidate.ts";
import { createWechatpayCandidateFixture } from "../fixtures/wechatpay-candidate.ts";

function setup() {
  const fixture = createWechatpayCandidateFixture(), userId = randomUUID(), orderId = randomUUID(), key = randomUUID();
  const principal = { accountId: userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
  let attempt: PaymentAttempt = { id: randomUUID(), orderId, provider: "wechatpay", providerPaymentId: null, amountMinor: 10000, currency: "CNY", status: "pending", clientAction: {}, providerExpiresAt: null, failureCode: null, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const order: PaymentAuthority["order"] = { id: orderId, orderNo: "SYNTHETIC-CANDIDATE", status: "pending_payment", paymentStatus: "unpaid", totalMinor: 10000, currency: "CNY", paymentDueAt: new Date(Date.now() + 1800000).toISOString(), paymentAnomaly: null };
  let recovery: WechatpayPrepayRecovery | null = null, reserved = false;
  const repository = {
    ensurePrincipal: vi.fn(), reserveIntent: vi.fn<PaymentRepository["reserveIntent"]>(async () => { const created = !reserved; reserved = true; return { attempt, order, created }; }),
    authority: vi.fn(async () => ({ order, attempts: reserved ? [attempt] : [], hasMoreAttempts: false })),
    intentByIdempotencyKey: vi.fn(async () => attempt), latestQueryable: vi.fn(async () => attempt),
    completeIntent: vi.fn(), failIntent: vi.fn(), applyProviderFact: vi.fn<PaymentRepository["applyProviderFact"]>(async () => ({ applied: true, replayed: false, outcome: "succeeded" as const, orderId })),
    listAnomalies: vi.fn(), anomalySummary: vi.fn(), anomalyDetail: vi.fn(), listOrphanedFacts: vi.fn(), listQueryBacklog: vi.fn(), listQueryJobs: vi.fn(), claimQueryJob: vi.fn(), completeQueryJob: vi.fn(), failQueryJob: vi.fn(), paymentOperationsSummary: vi.fn(),
  } satisfies PaymentRepository;
  const store = {
    recover: vi.fn<WechatpayPrepayRepository["recover"]>(async () => recovery),
    begin: vi.fn<WechatpayPrepayRepository["begin"]>(async (scope, command) => {
      attempt = { ...attempt, providerPaymentId: command.reference.providerPaymentId };
      recovery = { journal: { version: 1, token: randomUUID(), contextHash: scope.contextHash, commandHash: command.bodySha256, startedAt: new Date().toISOString(), receipt: null }, receiptUsable: false };
      return { claimed: true, recovery };
    }),
    save: vi.fn<WechatpayPrepayRepository["save"]>(async (_scope, _token, receipt) => {
      recovery = { journal: { ...recovery!.journal, receipt }, receiptUsable: true }; attempt = { ...attempt, providerExpiresAt: receipt.expiresAt }; return recovery;
    }),
    readAction: vi.fn<WechatpayAppActionRepository["readAction"]>(async (_scope, issue) => recovery?.receiptUsable && recovery.journal.receipt ? issue(recovery.journal.receipt) : null),
  };
  const candidate = createWechatpayPaymentCandidate(repository, store, fixture.options);
  const create = () => candidate.service.createIntent(principal, orderId, { provider: "wechatpay", amountMinor: 1, prepayId: "untrusted" }, key);
  return { fixture, principal, userId, orderId, key, order, repository, store, candidate, create, setAttempt: (patch: Partial<PaymentAttempt>) => { attempt = { ...attempt, ...patch }; } };
}
it("candidate construction does no IO and never starts its query worker", () => {
  const s = setup(); expect(s.fixture.calls).toEqual([]); expect(s.repository.reserveIntent).not.toHaveBeenCalled(); expect(s.repository.claimQueryJob).not.toHaveBeenCalled();
});
it("candidate creates from owned authority and separates the idempotent receipt from short-lived APP credentials", async () => {
  const s = setup(), first = await s.create(), replay = await s.create();
  expect(first).toMatchObject({ status: 201, replayed: false }); expect(replay).toMatchObject({ status: 200, replayed: true });
  expect(s.fixture.calls).toHaveLength(1); expect(JSON.parse(s.fixture.calls[0]!.body!).amount.total).toBe(10000);
  expect(s.store.begin.mock.calls[0]![0].userId).toBe(s.userId); expect(s.store.begin.mock.calls[0]![0].request.idempotencyKey).toBe(s.key);
  expect(JSON.stringify(first)).not.toContain("synthetic-candidate-prepay"); expect(first.item.attempts[0]!.clientAction).toEqual({});
  expect((await s.candidate.actions.read(s.principal, s.orderId, s.key)).status).toBe("ready");
  expect(s.repository.completeIntent).not.toHaveBeenCalled(); expect(s.repository.failIntent).not.toHaveBeenCalled();
});
it("candidate unknown POST keeps the journal and retry confirms the original local intent without resending", async () => {
  const s = setup(); s.fixture.losePost(); await expect(s.create()).rejects.toMatchObject({ code: "WECHATPAY_APP_ORDER_OUTCOME_UNKNOWN", retryable: true });
  expect(await s.create()).toMatchObject({ status: 200, replayed: true }); expect(s.fixture.calls).toHaveLength(1);
  expect(await s.candidate.actions.read(s.principal, s.orderId, s.key)).toEqual({ status: "reconciliation_required", action: null });
  expect(s.repository.failIntent).not.toHaveBeenCalled();
});
it("candidate storage uncertainty propagates before channel IO without terminal failure", async () => {
  const s = setup(); s.store.recover.mockRejectedValue(new Error("Synthetic read unavailable")); await expect(s.create()).rejects.toThrow("Synthetic read unavailable");
  expect(s.fixture.calls).toEqual([]); expect(s.repository.failIntent).not.toHaveBeenCalled();
});
it("candidate rejects another provider before principal writes or reservation", async () => {
  const s = setup(); await expect(s.candidate.service.createIntent(s.principal, s.orderId, { provider: "alipay" }, s.key)).rejects.toMatchObject({ code: "PAYMENT_PROVIDER_NOT_AVAILABLE" });
  expect(s.repository.ensurePrincipal).not.toHaveBeenCalled(); expect(s.repository.reserveIntent).not.toHaveBeenCalled();
});
it("candidate does not dispatch a failed or collected intent", async () => {
  const s = setup(); s.setAttempt({ status: "failed" }); await expect(s.create()).rejects.toMatchObject({ code: "PAYMENT_INTENT_TERMINAL" });
  s.setAttempt({ status: "succeeded" }); await s.create(); expect(s.store.recover).not.toHaveBeenCalled(); expect(s.fixture.calls).toEqual([]);
});
it("candidate captures the original principal before awaited account IO", async () => {
  const s = setup(); s.repository.ensurePrincipal.mockImplementation(async () => { s.principal.accountId = randomUUID(); }); await s.create();
  expect(s.repository.reserveIntent.mock.calls[0]![0]).toBe(s.userId); expect(s.store.begin.mock.calls[0]![0].userId).toBe(s.userId);
});
it("candidate query and notification both pass authenticated facts to the same authority repository", async () => {
  const s = setup(); await s.create(); await s.candidate.service.refresh(s.principal, s.orderId);
  expect(s.repository.applyProviderFact.mock.calls[0]![0]).toMatchObject({ verificationMethod: "provider_query", status: "succeeded", amountMinor: 10000 });
  const outTradeNo = JSON.parse(s.fixture.calls[0]!.body!).out_trade_no, notification = s.fixture.notification(outTradeNo);
  await s.candidate.service.webhook("wechatpay", notification.rawBody, notification.headers);
  expect(s.repository.applyProviderFact.mock.calls[1]![0]).toMatchObject({ verificationMethod: "webhook_signature", signatureVerified: true, amountMinor: 10000 });
});
it("candidate rejects unauthenticated notification bytes without applying facts", async () => {
  const s = setup(), notification = s.fixture.notification(randomUUID().replaceAll("-", ""));
  await expect(s.candidate.service.webhook("wechatpay", Buffer.concat([notification.rawBody, Buffer.from(" ")]), notification.headers)).rejects.toThrow();
  expect(s.repository.applyProviderFact).not.toHaveBeenCalled();
});
it("candidate requires one explicit trusted description policy", () => {
  const s = setup(); expect(() => createWechatpayPaymentCandidate(s.repository, s.store, { ...s.fixture.options, describeOrder: undefined as never })).toThrow(); expect(s.fixture.calls).toEqual([]);
});
