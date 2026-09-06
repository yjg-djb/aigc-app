import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { paymentFingerprint } from "../../server/context/payment.ts";
import { createWechatpayAppActionReader } from "../../server/orchestration/wechatpay-app-action-reader.ts";

function setup() {
  const userId = randomUUID(), orderId = randomUUID(), key = randomUUID();
  const principal = { accountId: userId, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null,
    role: "consumer" as const, assuranceLevel: null, authenticationMethods: [] };
  const attempt = { id: randomUUID(), orderId, provider: "wechatpay", providerPaymentId: "synthetic-reference", amountMinor: 10000, currency: "CNY",
    status: "pending" as const, clientAction: {}, providerExpiresAt: null, failureCode: null, createdAt: "2026-09-06T00:00:00.000Z", updatedAt: "2026-09-06T00:00:00.000Z" };
  const authority = { order: { id: orderId, orderNo: "SYNTHETIC-1", status: "pending_payment" as const, paymentStatus: "unpaid" as const,
    totalMinor: 10000, currency: "CNY", paymentDueAt: "2026-09-06T23:00:00.000Z", paymentAnomaly: null }, attempts: [attempt], hasMoreAttempts: false };
  const repository = { intentByIdempotencyKey: vi.fn().mockResolvedValue(attempt), authority: vi.fn().mockResolvedValue(authority) };
  const actions = { read: vi.fn().mockResolvedValue({ status: "reconciliation_required", action: null }) }, describe = vi.fn(() => "Synthetic order");
  return { principal, userId, orderId, key, attempt, authority, repository, actions, describe, reader: createWechatpayAppActionReader(repository, actions, describe) };
}
it("reconstructs action inputs only from the owner-scoped intent and server authority", async () => {
  const s = setup(); await s.reader.read(s.principal, s.orderId, s.key);
  expect(s.repository.intentByIdempotencyKey).toHaveBeenCalledWith(s.userId, s.orderId, s.key);
  expect(s.actions.read).toHaveBeenCalledWith(s.userId, paymentFingerprint({ orderId: s.orderId, provider: "wechatpay" }),
    { localPaymentId: s.attempt.id, orderId: s.orderId, orderNo: "SYNTHETIC-1", provider: "wechatpay", amountMinor: 10000, currency: "CNY", expiresAt: s.authority.order.paymentDueAt, idempotencyKey: s.key }, "Synthetic order");
});
it("does not look up authority or sign when the original key is not owned", async () => {
  const s = setup(); s.repository.intentByIdempotencyKey.mockResolvedValue(null);
  await expect(s.reader.read(s.principal, s.orderId, s.key)).rejects.toMatchObject({ code: "PAYMENT_INTENT_NOT_FOUND" });
  expect(s.repository.authority).not.toHaveBeenCalled(); expect(s.actions.read).not.toHaveBeenCalled();
});
it.each(["amount", "provider", "order"])("rejects an inconsistent server snapshot: %s", async kind => {
  const s = setup(); s.repository.intentByIdempotencyKey.mockResolvedValue({ ...s.attempt,
    ...(kind === "amount" ? { amountMinor: 1 } : kind === "provider" ? { provider: "alipay" } : { orderId: randomUUID() }) });
  await expect(s.reader.read(s.principal, s.orderId, s.key)).rejects.toMatchObject({ code: "PAYMENT_INTENT_ORDER_MISMATCH" });
  expect(s.actions.read).not.toHaveBeenCalled();
});
it("does not sign failed, paid or unbound attempts", async () => {
  for (const patch of [{ status: "failed" }, { status: "succeeded" }, { providerPaymentId: null }]) {
    const s = setup(); s.repository.intentByIdempotencyKey.mockResolvedValue({ ...s.attempt, ...patch });
    expect(await s.reader.read(s.principal, s.orderId, s.key)).toEqual({ status: "reconciliation_required", action: null });
    expect(s.describe).not.toHaveBeenCalled(); expect(s.actions.read).not.toHaveBeenCalled();
  }
});
it("validates references before IO and captures the authenticated account before awaits", async () => {
  const s = setup(); await expect(s.reader.read(s.principal, "invalid", s.key)).rejects.toThrow();
  expect(s.repository.intentByIdempotencyKey).not.toHaveBeenCalled();
  s.repository.intentByIdempotencyKey.mockImplementation(async () => { s.principal.accountId = randomUUID(); return s.attempt; });
  await s.reader.read(s.principal, s.orderId, s.key); expect(s.repository.authority).toHaveBeenCalledWith(s.userId, s.orderId);
  expect(s.actions.read.mock.calls[0]![0]).toBe(s.userId);
});
