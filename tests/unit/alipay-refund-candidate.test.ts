import { expect, it, vi } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { createAlipayRefundCandidate } from "../../server/orchestration/alipay-refund-candidate.ts";
import { createAlipayRefundCandidateRoutes } from "../../server/api/routes/alipay-refund-candidate-routes.ts";
import { alipayVerifierOptions } from "../fixtures/alipay-app.ts";

const id = "12345678-1234-4234-8234-123456789abc";
const principal: IdentityPrincipal = { accountId: id, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
function setup() {
  const repositories: Parameters<typeof createAlipayRefundCandidate>[0] = {
    commands: { prepare: vi.fn(async () => { throw new Error("Unexpected command"); }), claim: vi.fn(), save: vi.fn() },
    business: { authorize: vi.fn(), applyLatest: vi.fn(async () => ({ refundId: id, status: "succeeded" as const, replayed: true, inventoryDecision: null })) },
    operations: { list: vi.fn(async () => []), read: vi.fn(), recheck: vi.fn(async () => ({ replayed: false })), claim: vi.fn(async () => ({ refundId: id, merchantKey: "2021000000000001:2088000000000001", token: "synthetic", revision: 1, attempt: 1 })), finish: vi.fn(async () => {}) },
  };
  const options = { ...alipayVerifierOptions(), fetcher: vi.fn(async () => { throw new Error("Unexpected network"); }), timeoutMs: 1000, notifyUrl: "https://merchant.example.test/refunds", reason: "Synthetic refund", workerId: "test-worker" };
  return { repositories, options, candidate: createAlipayRefundCandidate(repositories, options) };
}
it.each([{ role: "consumer" as const }, { assuranceLevel: "aal1" as const }])("rejects weak administrator authority before operations: %j", overrides => {
  const s = setup(), actor = { ...principal, ...overrides };
  expect(() => s.candidate.admin.list(actor)).toThrow(); expect(() => s.candidate.admin.read(actor, id)).toThrow();
  expect(() => s.candidate.admin.recheck(actor, id, id, "Synthetic review")).toThrow(); expect(s.repositories.operations.list).not.toHaveBeenCalled();
});
it("validates worker policy and manual review input", () => {
  const s = setup(); expect(() => createAlipayRefundCandidate(s.repositories, { ...s.options, leaseSeconds: 0 })).toThrow();
  for (const note of ["short", "Synthetic\nreview", "x".repeat(501)]) expect(() => s.candidate.admin.recheck(principal, id, id, note)).toThrow();
  expect(s.repositories.operations.recheck).not.toHaveBeenCalled();
});
it("does not claim when cancelled and exposes only the scheduled recovery path", async () => {
  const s = setup(); await expect(s.candidate.scheduler.runOnce(AbortSignal.abort())).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_STOPPED" });
  expect(s.repositories.operations.claim).not.toHaveBeenCalled();
});
it("returns idle without business execution when no lease is due", async () => {
  const s = setup(); vi.mocked(s.repositories.operations.claim).mockResolvedValue(null);
  expect(await s.candidate.scheduler.runOnce()).toEqual({ status: "idle" }); expect(s.repositories.business.applyLatest).not.toHaveBeenCalled();
});
it("checkpoints an authoritative completed projection without network dispatch", async () => {
  const s = setup(); expect(await s.candidate.scheduler.runOnce()).toMatchObject({ status: "completed", refundId: id });
  expect(s.repositories.commands.prepare).not.toHaveBeenCalled(); expect(s.repositories.operations.finish).toHaveBeenCalledWith(expect.anything(), { status: "completed", errorCode: null });
});
it.each(["ALIPAY_REFUND_OUTCOME_UNKNOWN", "ALIPAY_REFUND_QUERY_UNCONFIRMED"])("retries a known uncertain result: %s", async code => {
  const s = setup(); vi.mocked(s.repositories.business.applyLatest).mockRejectedValue(Object.assign(new Error("synthetic"), { code }));
  expect(await s.candidate.scheduler.runOnce()).toMatchObject({ status: "retry_wait", errorCode: code });
});
it("redacts unexpected execution errors into an explicit review state", async () => {
  const s = setup(); vi.mocked(s.repositories.business.applyLatest).mockRejectedValue(new Error("private synthetic material"));
  expect(await s.candidate.scheduler.runOnce()).toMatchObject({ status: "needs_review", errorCode: "ALIPAY_REFUND_EXECUTION_REVIEW_REQUIRED" });
  expect(JSON.stringify(vi.mocked(s.repositories.operations.finish).mock.calls)).not.toContain("private");
});
it("stops retries at the durable attempt budget", async () => {
  const s = setup(); vi.mocked(s.repositories.operations.claim).mockResolvedValue({ refundId: id, merchantKey: "2021000000000001:2088000000000001", token: "synthetic", revision: 12, attempt: 12 });
  vi.mocked(s.repositories.business.applyLatest).mockRejectedValue({ code: "ALIPAY_REFUND_QUERY_UNCONFIRMED" });
  expect(await s.candidate.scheduler.runOnce()).toMatchObject({ status: "needs_review", errorCode: "ALIPAY_REFUND_RETRY_BUDGET_EXHAUSTED" });
});
it("propagates checkpoint failure and preserves a cancelled lease for expiry recovery", async () => {
  const s = setup(); vi.mocked(s.repositories.operations.finish).mockRejectedValue(new Error("storage unavailable"));
  await expect(s.candidate.scheduler.runOnce()).rejects.toThrow("storage unavailable");
  vi.mocked(s.repositories.operations.finish).mockClear(); vi.mocked(s.repositories.business.applyLatest).mockRejectedValue({ code: "ALIPAY_REFUND_COMMAND_STOPPED" });
  await expect(s.candidate.scheduler.runOnce()).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_STOPPED" }); expect(s.repositories.operations.finish).not.toHaveBeenCalled();
});
function routeSetup(actor = principal) {
  const admin = { prepare: vi.fn(async () => ({ refundId: id })), list: vi.fn(async () => []), read: vi.fn(async () => ({ refundId: id })), recheck: vi.fn(async () => ({ replayed: false })) };
  const readJsonBody = vi.fn(async (): Promise<unknown> => ({})), send = vi.fn(), setHeader = vi.fn();
  const route = createAlipayRefundCandidateRoutes({ candidate: { admin }, authenticate: async () => actor, readJsonBody, send });
  const call = (path: string, method = "GET", key: string | undefined = id) => route({ req: { method, headers: key ? { "idempotency-key": key } : {} } as IncomingMessage, res: { setHeader } as unknown as ServerResponse, url: new URL(path, "https://merchant.example.test") });
  return { admin, readJsonBody, send, setHeader, call };
}
it.each([{ role: "consumer" as const }, { assuranceLevel: "aal1" as const }])("denies candidate routes before body access: %j", overrides => {
  const s = routeSetup({ ...principal, ...overrides });
  return expect(s.call(`/api/admin/after-sales/${id}/alipay-refund`, "POST")).rejects.toMatchObject({ statusCode: 403 }).then(() => {
    expect(s.readJsonBody).not.toHaveBeenCalled(); expect(s.setHeader).toHaveBeenCalledWith("Cache-Control", "no-store, private");
  });
});
it.each(["?limit=0", "?limit=51", "?limit=2&limit=3", "?amount=1"])("rejects ambiguous list query %s", async query => {
  const s = routeSetup(); await expect(s.call(`/api/admin/alipay-refunds${query}`)).rejects.toMatchObject({ statusCode: 400 }); expect(s.admin.list).not.toHaveBeenCalled();
});
it("dispatches bounded list and detail reads with private caching", async () => {
  const s = routeSetup(); expect(await s.call("/api/admin/alipay-refunds?limit=50")).toBe(true); expect(s.admin.list).toHaveBeenCalledWith(principal, 50);
  await s.call(`/api/admin/alipay-refunds/${id}`); expect(s.admin.read).toHaveBeenCalledWith(principal, id);
});
it("rejects caller supplied money before preparation", async () => {
  const s = routeSetup(); s.readJsonBody.mockResolvedValue({ amount: 1 });
  await expect(s.call(`/api/admin/after-sales/${id}/alipay-refund`, "POST")).rejects.toMatchObject({ statusCode: 400 }); expect(s.admin.prepare).not.toHaveBeenCalled();
});
it("requires a single idempotency header and acknowledges review as queued", async () => {
  const s = routeSetup(); s.readJsonBody.mockResolvedValue({ note: "Synthetic review" });
  await expect(s.call(`/api/admin/alipay-refunds/${id}/recheck`, "POST", "")).rejects.toMatchObject({ statusCode: 400 });
  await s.call(`/api/admin/alipay-refunds/${id}/recheck`, "POST"); expect(s.admin.recheck).toHaveBeenCalledWith(principal, id, id, "Synthetic review");
  expect(s.send).toHaveBeenCalledWith(expect.anything(), 202, { replayed: false });
});
it("requires candidate lease duration to cover its bounded HTTP exchange", () => {
  const s = setup(); expect(() => createAlipayRefundCandidate(s.repositories, { ...s.options, leaseSeconds: 9 })).toThrow();
  expect(s.repositories.operations.claim).not.toHaveBeenCalled();
});
it("leaves unrelated routes unhandled without authentication or channel work", async () => {
  const s = routeSetup(); expect(await s.call("/api/payments/refunds/provider-events/alipay", "POST")).toBe(false);
  expect(s.readJsonBody).not.toHaveBeenCalled(); expect(s.admin.prepare).not.toHaveBeenCalled();
});
it("constructs an inert candidate with no implicit polling, scheduling or network", () => {
  const s = setup(); expect(s.repositories.operations.claim).not.toHaveBeenCalled(); expect(s.options.fetcher).not.toHaveBeenCalled();
  expect(Object.keys(s.candidate)).toEqual(["admin", "scheduler"]);
});
