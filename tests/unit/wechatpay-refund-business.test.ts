import { expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { WechatpayRefundBusinessRepository, WechatpayRefundRunner } from "../../server/context/wechatpay-refund-business.ts";
import { createWechatpayRefundBusinessService } from "../../server/orchestration/wechatpay-refund-business-service.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

const id = "12345678-1234-4234-8234-123456789abc";
const principal: IdentityPrincipal = { accountId: id, subject: "synthetic", issuer: "synthetic", email: null, displayName: "Synthetic", avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
function setup() {
  const options = { ...createWechatpayQueryFixture().options, notifyUrl: "https://merchant.example.test/refunds" };
  const repository: WechatpayRefundBusinessRepository = { authorize: vi.fn(async () => ({ refundId: id, afterSaleId: id, replayed: false })), applyLatest: vi.fn(async () => ({ refundId: id, status: "succeeded" as const, replayed: true, inventoryDecision: "inventory_restored" })) };
  const runner: WechatpayRefundRunner = { run: vi.fn(async () => { throw new Error("Unexpected dispatch"); }) };
  return { repository, runner, options, service: createWechatpayRefundBusinessService(repository, runner, options, "Synthetic refund", { access: async userId => ({ userId, roles: ["finance_operator"], permissions: ["platform.finance.manage"], source: "postgres" }) }) };
}
it.each([{ role: "consumer" as const }, { assuranceLevel: "aal1" as const }])("requires both platform role and AAL2 before persistence: %j", overrides => {
  const s = setup(); expect(() => s.service.prepare({ ...principal, ...overrides }, id, id)).toThrow(); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("validates identifiers before persisting authorization", () => {
  const s = setup(); expect(() => s.service.prepare(principal, "invalid", id)).toThrow(); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("validates server policy before authorization can be written", () => {
  const s = setup(); expect(() => createWechatpayRefundBusinessService(s.repository, s.runner, s.options, "中".repeat(27))).toThrow(); expect(s.repository.authorize).not.toHaveBeenCalled();
});
it("returns a terminal stored projection without another network command", async () => {
  const s = setup(); expect(await s.service.reconcile(id)).toMatchObject({ status: "succeeded" as const, replayed: true }); expect(s.runner.run).not.toHaveBeenCalled();
});
it("honors cancellation before projection or channel work", async () => {
  const s = setup(); await expect(s.service.reconcile(id, AbortSignal.abort())).rejects.toMatchObject({ code: "WECHATPAY_REFUND_COMMAND_STOPPED" }); expect(s.repository.applyLatest).not.toHaveBeenCalled(); expect(s.runner.run).not.toHaveBeenCalled();
});
