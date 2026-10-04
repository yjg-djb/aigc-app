import { expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AlipayRefundBusinessRepository, AlipayRefundRunner } from "../../server/context/alipay-refund-business.ts";
import { createAlipayRefundBusinessService } from "../../server/orchestration/alipay-refund-business-service.ts";
import { alipayVerifierOptions } from "../fixtures/alipay-app.ts";

const id = "12345678-1234-4234-8234-123456789abc";
const principal: IdentityPrincipal = { accountId: id, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
function setup() {
  const options = alipayVerifierOptions();
  const repository: AlipayRefundBusinessRepository = { authorize: vi.fn(async () => ({ refundId: id, afterSaleId: id, replayed: false })), applyLatest: vi.fn(async () => ({ refundId: id, status: "succeeded" as const, replayed: true, inventoryDecision: "inventory_restored" })) };
  const runner: AlipayRefundRunner = { run: vi.fn(async () => { throw new Error("Unexpected dispatch"); }) };
  return { repository, runner, options, service: createAlipayRefundBusinessService(repository, runner, options, "Synthetic refund", { access: async userId => ({ userId, roles: ["finance_operator"], permissions: ["platform.finance.manage"], source: "postgres" }) }) };
}
it.each([{ role: "consumer" as const }, { assuranceLevel: "aal1" as const }])("requires both platform role and AAL2 before persistence: %j", overrides => {
  const s = setup(); expect(() => s.service.prepare({ ...principal, ...overrides }, id, id)).toThrow(); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("validates identifiers before persisting authorization", () => {
  const s = setup(); expect(() => s.service.prepare(principal, "invalid", id)).toThrow(); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("validates server policy before authorization can be written", () => {
  const s = setup(); expect(() => createAlipayRefundBusinessService(s.repository, s.runner, s.options, "中".repeat(86))).toThrow(); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("returns a terminal stored projection without another network command", async () => {
  const s = setup(); expect(await s.service.reconcile(id)).toMatchObject({ status: "succeeded" as const, replayed: true }); expect(s.runner.run).not.toHaveBeenCalled();
});
it("honors cancellation before projection or channel work", async () => {
  const s = setup(); await expect(s.service.reconcile(id, AbortSignal.abort())).rejects.toMatchObject({ code: "ALIPAY_REFUND_COMMAND_STOPPED" }); expect(s.repository.applyLatest).not.toHaveBeenCalled(); expect(s.runner.run).not.toHaveBeenCalled();
});
it("rejects an invalid platform verification key before authorization", () => {
  const s = setup(); expect(() => createAlipayRefundBusinessService(s.repository, s.runner, { ...s.options, alipayPublicKeyPem: "invalid" }, "Synthetic refund")).toThrow();
  expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("does not run the channel when stored business state cannot be read", async () => {
  const s = setup(); vi.mocked(s.repository.applyLatest).mockRejectedValue(new Error("Synthetic database unavailable"));
  await expect(s.service.reconcile(id)).rejects.toThrow("Synthetic database unavailable"); expect(s.runner.run).not.toHaveBeenCalled();
});
it("propagates unknown channel outcomes without applying a fabricated result", async () => {
  const s = setup(); vi.mocked(s.repository.applyLatest).mockResolvedValue({ refundId: id, status: "waiting", replayed: false, inventoryDecision: null });
  vi.mocked(s.runner.run).mockRejectedValue(new Error("Synthetic outcome unknown"));
  await expect(s.service.reconcile(id)).rejects.toThrow("Synthetic outcome unknown"); expect(s.repository.applyLatest).toHaveBeenCalledTimes(1);
});
it("captures merchant policy before caller configuration changes", async () => {
  const s = setup(); const appId = s.options.appId; s.options.appId = "2021000000000002";
  await s.service.prepare(principal, id, id); expect(vi.mocked(s.repository.authorize).mock.calls[0]![3].appId).toBe(appId);
});
