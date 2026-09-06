// @vitest-environment node
import { randomUUID } from "node:crypto";
import { IncomingMessage, ServerResponse } from "node:http";
import { Socket } from "node:net";
import { describe, expect, it, vi } from "vitest";
import type { AlipayAppActionReadResult } from "../../server/context/alipay-app-action.ts";
import { paymentFingerprint } from "../../server/context/payment.ts";
import { createAlipayAppActionReader } from "../../server/orchestration/alipay-app-action-reader.ts";
import { createAlipayAppActionRoutes } from "../../server/api/routes/alipay-app-action-routes.ts";
import { createAlipayAppOrderSigner } from "../../server/integrations/alipay-app-order.ts";
import { alipayInput, alipayOptions } from "../fixtures/alipay-app.ts";

function setup() {
  const request = alipayInput(), userId = randomUUID(), principal = { accountId: userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
  const command = createAlipayAppOrderSigner(alipayOptions()).prepareIntent(request, "Synthetic order");
  const attempt = { id: request.localPaymentId, orderId: request.orderId, provider: "alipay", providerPaymentId: command.reference.providerPaymentId, amountMinor: request.amountMinor, currency: "CNY", status: "pending", clientAction: {}, providerExpiresAt: command.effectiveExpiresAt, failureCode: null, createdAt: command.signedAt, updatedAt: command.signedAt };
  const authority = { order: { id: request.orderId, orderNo: request.orderNo, status: "pending_payment", paymentStatus: "unpaid", totalMinor: request.amountMinor, currency: "CNY", paymentDueAt: request.expiresAt, paymentAnomaly: null }, attempts: [attempt], hasMoreAttempts: false };
  const repository = { intentByIdempotencyKey: vi.fn().mockResolvedValue(attempt), authority: vi.fn().mockResolvedValue(authority) };
  const recovery = { recover: vi.fn().mockResolvedValue({ status: "ready", command, replayed: true }) }, description = vi.fn(() => "Synthetic order");
  const reader = createAlipayAppActionReader(repository, recovery, description);
  return { request, userId, principal, command, attempt, authority, repository, recovery, description, reader, read: () => reader.read(principal, request.orderId, request.idempotencyKey) };
}
describe("Alipay owned original-key action reader", () => {
  it("rebuilds solely from owned authority and projects an exact handoff contract", async () => {
    const s = setup(), result = await s.read();
    expect(s.repository.intentByIdempotencyKey).toHaveBeenCalledWith(s.userId, s.request.orderId, s.request.idempotencyKey);
    expect(s.recovery.recover).toHaveBeenCalledWith(s.userId, paymentFingerprint({ orderId: s.request.orderId, provider: "alipay" }), s.request, "Synthetic order");
    expect(result).toEqual({ status: "ready", action: { version: 1, type: "alipay_app", localPaymentId: s.request.localPaymentId, orderId: s.request.orderId, idempotencyKey: s.request.idempotencyKey, providerPaymentId: s.command.reference.providerPaymentId, issuedAt: s.command.signedAt, expiresAt: s.command.effectiveExpiresAt, parameters: { orderString: s.command.orderString } } });
  });
  it("does not read authority or recover for an unowned original key", async () => {
    const s = setup(); s.repository.intentByIdempotencyKey.mockResolvedValue(null);
    await expect(s.read()).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" }); expect(s.repository.authority).not.toHaveBeenCalled(); expect(s.recovery.recover).not.toHaveBeenCalled();
  });
  it("handles a disappeared authoritative order without returning credentials", async () => {
    const s = setup(); s.repository.authority.mockResolvedValue(null); await expect(s.read()).rejects.toMatchObject({ code: "ORDER_NOT_FOUND" }); expect(s.recovery.recover).not.toHaveBeenCalled();
  });
  it.each(["amount", "currency", "provider", "attemptOrder", "authorityOrder"])("rejects an inconsistent %s", async field => {
    const s = setup(); if (field === "amount") s.attempt.amountMinor++; if (field === "currency") s.attempt.currency = "USD";
    if (field === "provider") s.attempt.provider = "wechatpay"; if (field === "attemptOrder") s.attempt.orderId = randomUUID(); if (field === "authorityOrder") s.authority.order.id = randomUUID();
    await expect(s.read()).rejects.toMatchObject({ code: "PAYMENT_INTENT_ORDER_MISMATCH" }); expect(s.recovery.recover).not.toHaveBeenCalled();
  });
  it.each(["unbound", "failed", "refunded", "closedOrder", "paidOrder"])("withholds %s before invoking recovery or the title policy", async field => {
    const s = setup(); if (field === "unbound") s.repository.intentByIdempotencyKey.mockResolvedValue({ ...s.attempt, providerPaymentId: null });
    if (field === "failed" || field === "refunded") s.attempt.status = field; if (field === "closedOrder") s.authority.order.status = "closed"; if (field === "paidOrder") s.authority.order.paymentStatus = "paid";
    expect(await s.read()).toEqual({ status: "reconciliation_required", action: null }); expect(s.recovery.recover).not.toHaveBeenCalled(); expect(s.description).not.toHaveBeenCalled();
  });
  it("validates keys before IO and captures the authenticated account before awaits", async () => {
    const s = setup(); await expect(s.reader.read(s.principal, s.request.orderId, "invalid")).rejects.toThrow(); expect(s.repository.intentByIdempotencyKey).not.toHaveBeenCalled();
    s.repository.intentByIdempotencyKey.mockImplementation(async () => { s.principal.accountId = randomUUID(); return s.attempt; }); await s.read();
    expect(s.repository.authority).toHaveBeenCalledWith(s.userId, s.request.orderId); expect(s.recovery.recover.mock.calls[0]![0]).toBe(s.userId);
  });
  it("honors the locked recovery decision after an initially pending snapshot", async () => {
    const s = setup(); s.recovery.recover.mockResolvedValue({ status: "reconciliation_required", command: null, replayed: true }); expect(await s.read()).toEqual({ status: "reconciliation_required", action: null });
  });
  it("propagates journal conflicts without returning or recreating an action", async () => {
    const s = setup(); s.recovery.recover.mockRejectedValue(new Error("journal conflict")); await expect(s.read()).rejects.toThrow("journal conflict");
  });
});

describe("candidate Alipay action HTTP route", () => {
  function routeSetup() {
    const s = setup(), req = new IncomingMessage(new Socket()), res = new ServerResponse(req); req.method = "GET";
    const url = new URL(`https://candidate.example.test/api/orders/${s.request.orderId}/payment-intents/by-idempotency/${s.request.idempotencyKey}/alipay-app-action`);
    const authenticate = vi.fn(async () => s.principal), send = vi.fn(), service = { read: vi.fn<() => Promise<AlipayAppActionReadResult>>().mockResolvedValue({ status: "reconciliation_required", action: null }) };
    const route = createAlipayAppActionRoutes({ authenticate, send, service }); return { ...s, req, res, url, authenticate, send, service, route };
  }
  it("authenticates before owned reads and sends a non-cacheable response", async () => {
    const s = routeSetup(); expect(await s.route(s)).toBe(true); expect(s.service.read).toHaveBeenCalledWith(s.principal, s.request.orderId, s.request.idempotencyKey);
    expect(s.authenticate.mock.invocationCallOrder[0]).toBeLessThan(s.service.read.mock.invocationCallOrder[0]!); expect(s.send).toHaveBeenCalledWith(s.res, 200, { status: "reconciliation_required", action: null }); expect(s.res.getHeader("Cache-Control")).toBe("no-store, private");
  });
  it("rejects unauthenticated reads without storage access and with no-store headers", async () => {
    const s = routeSetup(); s.authenticate.mockRejectedValue(new Error("unauthorized")); await expect(s.route(s)).rejects.toThrow("unauthorized"); expect(s.service.read).not.toHaveBeenCalled(); expect(s.res.getHeader("Cache-Control")).toBe("no-store, private");
  });
  it("rejects all query overrides after authentication", async () => {
    const s = routeSetup(); s.url.search = "?amount=1&subject=other"; await expect(s.route(s)).rejects.toMatchObject({ code: "PAYMENT_ACTION_QUERY_INVALID" }); expect(s.authenticate).toHaveBeenCalledOnce(); expect(s.service.read).not.toHaveBeenCalled(); expect(s.res.getHeader("Pragma")).toBe("no-cache");
  });
  it("preserves no-store when recovery fails", async () => {
    const s = routeSetup(); s.service.read.mockRejectedValue(new Error("conflict")); await expect(s.route(s)).rejects.toThrow("conflict"); expect(s.send).not.toHaveBeenCalled(); expect(s.res.getHeader("Cache-Control")).toBe("no-store, private");
  });
  it.each(["method", "path"])("does not claim an unrelated %s", async field => {
    const s = routeSetup(); if (field === "method") s.req.method = "POST"; else s.url.pathname = s.url.pathname.replace("alipay-app-action", "app-action");
    expect(await s.route(s)).toBe(false); expect(s.authenticate).not.toHaveBeenCalled(); expect(s.service.read).not.toHaveBeenCalled();
  });
});
