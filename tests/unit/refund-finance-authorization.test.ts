import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { permissionsFor, type PlatformRole } from "../../server/context/platform-governance.ts";
import { createRefundFinanceAuthorizer, type RefundFinanceRepository } from "../../server/orchestration/refund-finance-authorizer.ts";
import { createAlipayRefundCandidate } from "../../server/orchestration/alipay-refund-candidate.ts";
import { createWechatpayRefundCandidate } from "../../server/orchestration/wechatpay-refund-candidate.ts";
import { createAfterSalesService } from "../../server/orchestration/after-sales-service.ts";
import { createPostgresAfterSalesRepository } from "../../server/storage/postgres/after-sales-repository.ts";
import { alipayVerifierOptions } from "../fixtures/alipay-app.ts";
import { createWechatpayRefundNotificationFixture } from "../fixtures/wechatpay-refund-notification.ts";
import { createWechatpayQueryFixture } from "../fixtures/wechatpay-query.ts";

const id = randomUUID(), principal: IdentityPrincipal = { accountId: id, subject: id, issuer: "synthetic", email: null, displayName: "Synthetic",
  avatarUrl: null, role: "admin", assuranceLevel: "aal2", authenticationMethods: [] };
function grants(roles: PlatformRole[]): RefundFinanceRepository {
  return { access: vi.fn(async (userId: string) => ({ userId, roles, permissions: permissionsFor(roles), source: "postgres" as const })) };
}
function setup(provider: "alipay" | "wechatpay", platform?: RefundFinanceRepository) {
  const business = { authorize: vi.fn(async () => ({ refundId: id, afterSaleId: id, replayed: true })),
    applyLatest: vi.fn(async () => ({ refundId: id, status: "succeeded" as const, replayed: true, inventoryDecision: null })) };
  const operations = { list: vi.fn(async () => []), read: vi.fn(), recheck: vi.fn(async () => ({ replayed: true })), claim: vi.fn(async () => null), finish: vi.fn() };
  const repositories = { platform, business, operations, commands: { prepare: vi.fn(), claim: vi.fn(), save: vi.fn() }, notifications: { record: vi.fn(), pending: vi.fn() } };
  const common = { reason: "Synthetic refund", workerId: "finance-test", timeoutMs: 1000, fetcher: vi.fn(async () => { throw Error("Unexpected network"); }) };
  const candidate = provider === "alipay" ? createAlipayRefundCandidate(repositories, { ...alipayVerifierOptions(), ...common })
    : createWechatpayRefundCandidate(repositories, { ...createWechatpayQueryFixture().options, ...createWechatpayRefundNotificationFixture().options, notifyUrl: "https://example.test/refunds", ...common });
  return { candidate, business, operations, network: common.fetcher };
}

describe.each(["alipay", "wechatpay"] as const)("%s current refund finance permissions", provider => {
  it.each([{ roles: undefined }, { roles: [] }, { roles: ["order_operator"] as PlatformRole[] }])("fails closed before any refund operation: %j", async ({ roles }) => {
    const s = setup(provider, roles ? grants(roles) : undefined), code = roles ? "PLATFORM_PERMISSION_DENIED" : "REFUND_FINANCE_AUTHORIZATION_REQUIRED";
    for (const operation of [() => s.candidate.admin.prepare(principal, id, id), () => s.candidate.admin.list(principal),
      () => s.candidate.admin.read(principal, id), () => s.candidate.admin.recheck(principal, id, id, "Synthetic review")]) {
      await expect(operation()).rejects.toMatchObject({ code });
    }
    for (const call of [s.business.authorize, s.operations.list, s.operations.read, s.operations.recheck, s.network]) expect(call).not.toHaveBeenCalled();
    await expect(s.candidate.scheduler.runOnce()).resolves.toEqual({ status: "idle" });
  });
  it("keeps auditors read-only", async () => {
    const s = setup(provider, grants(["auditor"]));
    await s.candidate.admin.list(principal); await s.candidate.admin.read(principal, id);
    await expect(s.candidate.admin.prepare(principal, id, id)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(s.candidate.admin.recheck(principal, id, id, "Synthetic review")).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(s.operations.list).toHaveBeenCalledOnce(); expect(s.operations.read).toHaveBeenCalledOnce();
    expect(s.business.authorize).not.toHaveBeenCalled(); expect(s.operations.recheck).not.toHaveBeenCalled();
  });
  it("rechecks the same prepare/recheck keys after revocation", async () => {
    const roles: PlatformRole[] = ["finance_operator"], platform = grants(roles), s = setup(provider, platform);
    await s.candidate.admin.prepare(principal, id, id); await s.candidate.admin.recheck(principal, id, id, "Synthetic review");
    roles.splice(0);
    await expect(s.candidate.admin.prepare(principal, id, id)).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    await expect(s.candidate.admin.recheck(principal, id, id, "Synthetic review")).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
    expect(platform.access).toHaveBeenCalledTimes(4); expect(s.business.authorize).toHaveBeenCalledOnce(); expect(s.operations.recheck).toHaveBeenCalledOnce();
    expect(s.network).not.toHaveBeenCalled();
  });
  it("propagates a permission-store failure without a refund write", async () => {
    const s = setup(provider, { access: async () => { throw Error("Synthetic unavailable"); } });
    await expect(s.candidate.admin.prepare(principal, id, id)).rejects.toThrow("Synthetic unavailable");
    expect(s.business.authorize).not.toHaveBeenCalled();
  });
});

it("rejects grants for a different account", async () => {
  const access = grants(["super_admin"]).access;
  await expect(createRefundFinanceAuthorizer({ access: () => access(randomUUID()) })(principal, "manage")).rejects.toMatchObject({ code: "PLATFORM_PERMISSION_DENIED" });
});
it.each(["prepare_refund", "retry_refund"])("generic %s rejects missing finance configuration before a durable command", async action => {
  const database = { query: vi.fn(), run: vi.fn(), close: vi.fn(), health: vi.fn() };
  const repository = { ...createPostgresAfterSalesRepository(database), ensurePrincipal: vi.fn(async () => {}), prepareRefund: vi.fn() };
  const gateway = { configured: true, provider: "stripe" as const, requestRefund: vi.fn(), verifyWebhook: vi.fn() };
  await expect(createAfterSalesService(repository, gateway).transition(principal, "platform", id, { action, note: "Synthetic review", idempotencyKey: id }, id))
    .rejects.toMatchObject({ code: "REFUND_FINANCE_AUTHORIZATION_REQUIRED" });
  expect(repository.prepareRefund).not.toHaveBeenCalled(); expect(database.query).not.toHaveBeenCalled(); expect(database.run).not.toHaveBeenCalled(); expect(gateway.requestRefund).not.toHaveBeenCalled();
});
