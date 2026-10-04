import { createRefundFinanceAuthorizer, type RefundFinanceRepository } from "./refund-finance-authorizer.ts";
import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { requireAfterSaleUuid } from "../context/after-sales.ts";
import type { WechatpayRefundBusinessRepository, WechatpayRefundRunner } from "../context/wechatpay-refund-business.ts";
import { createWechatpayRefundSigner, validateWechatpayRefundReason, type WechatpayRefundSignerOptions } from "../integrations/wechatpay-refund.ts";

/** Candidate composition, deliberately absent from bootstrap and default refund gateway. */
export function createWechatpayRefundBusinessService(repository: WechatpayRefundBusinessRepository, runner: WechatpayRefundRunner, options: WechatpayRefundSignerOptions, reason: string, platform?: RefundFinanceRepository) {
  const authorizeFinance = createRefundFinanceAuthorizer(platform);
  createWechatpayRefundSigner(options);
  const policy = Object.freeze({ merchantId: options.merchantId, notifyUrl: options.notifyUrl, reason: validateWechatpayRefundReason(reason) });
  return Object.freeze({
    prepare(principal: IdentityPrincipal, afterSaleId: string, idempotencyKey: string) {
      requirePlatformAdmin(principal);
      const actorId = requireAfterSaleUuid(principal.accountId, "管理员"), id = requireAfterSaleUuid(afterSaleId, "售后单"), key = requireAfterSaleUuid(idempotencyKey, "幂等键");
      return authorizeFinance(principal, "manage").then(() => repository.authorize(actorId, id, key, policy));
    },
    async reconcile(refundId: string, signal?: AbortSignal) {
      const id = requireAfterSaleUuid(refundId, "退款单");
      if (signal?.aborted) throw Object.assign(new Error("退款候选执行已停止"), { code: "WECHATPAY_REFUND_COMMAND_STOPPED" });
      const existing = await repository.applyLatest(id);
      if (existing.status === "succeeded") return existing;
      await runner.run(id, signal);
      return repository.applyLatest(id);
    },
  });
}
