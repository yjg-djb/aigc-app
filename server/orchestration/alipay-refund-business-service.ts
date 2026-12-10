import { createRefundFinanceAuthorizer, type RefundFinanceRepository } from "./refund-finance-authorizer.ts";
import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { requireAfterSaleUuid, resolvePaymentDirectRefundLimitFen } from "../context/after-sales.ts";
import type { AlipayRefundBusinessRepository, AlipayRefundRunner } from "../context/alipay-refund-business.ts";
import { captureAlipayRefundPolicy, type AlipayRefundPolicyOptions } from "./alipay-refund-policy.ts";

/** Candidate composition, deliberately absent from bootstrap and default refund gateway. */
export function createAlipayRefundBusinessService(repository: AlipayRefundBusinessRepository, runner: AlipayRefundRunner, options: AlipayRefundPolicyOptions, reason: string, platform?: RefundFinanceRepository) {
  const authorizeFinance = createRefundFinanceAuthorizer(platform);
  const policy = captureAlipayRefundPolicy(options, reason);
  return Object.freeze({
    prepare(principal: IdentityPrincipal, afterSaleId: string, idempotencyKey: string) {
      requirePlatformAdmin(principal);
      const actorId = requireAfterSaleUuid(principal.accountId, "管理员"), id = requireAfterSaleUuid(afterSaleId, "售后单"), key = requireAfterSaleUuid(idempotencyKey, "幂等键");
      return authorizeFinance(principal, "manage").then(() => repository.authorize(actorId, id, key, policy));
    },
    prepareNextDirectRefund() {
      if (!repository.authorizeNextDirectMerchantRefund) return Promise.resolve(null);
      const maxFen = resolvePaymentDirectRefundLimitFen();
      if (maxFen <= 0) return Promise.resolve(null);
      return repository.authorizeNextDirectMerchantRefund(policy, maxFen / 100);
    },
    async reconcile(refundId: string, signal?: AbortSignal) {
      const id = requireAfterSaleUuid(refundId, "退款单");
      if (signal?.aborted) throw Object.assign(new Error("退款候选执行已停止"), { code: "ALIPAY_REFUND_COMMAND_STOPPED" });
      const existing = await repository.applyLatest(id);
      if (existing.status === "succeeded") return existing;
      await runner.run(id, signal);
      return repository.applyLatest(id);
    },
  });
}
