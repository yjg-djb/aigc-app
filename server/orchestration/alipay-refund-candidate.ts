import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { requireAfterSaleUuid } from "../context/after-sales.ts";
import type { AlipayRefundOperationsRepository, AlipayRefundWorkOutcome } from "../context/alipay-refund-operations.ts";
import type { AlipayRefundCommandRepository } from "../context/alipay-refund-command.ts";
import type { AlipayRefundBusinessRepository } from "../context/alipay-refund-business.ts";
import type { AlipayRefundClientOptions } from "../integrations/alipay-refund-http.ts";
import { createAlipayRefundCommandService } from "./alipay-refund-command-service.ts";
import { createAlipayRefundBusinessService } from "./alipay-refund-business-service.ts";

interface Repositories { readonly commands: AlipayRefundCommandRepository; readonly business: AlipayRefundBusinessRepository; readonly operations: AlipayRefundOperationsRepository; }
export function createAlipayRefundCandidate(repositories: Repositories, options: AlipayRefundClientOptions & { readonly reason: string; readonly workerId: string; readonly leaseSeconds?: number }) {
  const merchantKey = `${options.appId}:${options.sellerId}`, workerId = options.workerId, leaseSeconds = options.leaseSeconds ?? 30, operations = repositories.operations;
  if (!/^[A-Za-z0-9_-]{1,64}$/u.test(workerId) || !Number.isInteger(leaseSeconds) || leaseSeconds < 10 || leaseSeconds > 120) throw new Error("Invalid refund candidate worker policy");
  const commands = createAlipayRefundCommandService(repositories.commands, options, options.reason);
  const business = createAlipayRefundBusinessService(repositories.business, commands, options, options.reason);
  const actor = (principal: IdentityPrincipal) => { requirePlatformAdmin(principal); return requireAfterSaleUuid(principal.accountId, "管理员"); };
  return Object.freeze({
    admin: Object.freeze({
      prepare: business.prepare,
      list(principal: IdentityPrincipal, limit = 20) { return operations.list(actor(principal), merchantKey, limit); },
      read(principal: IdentityPrincipal, id: string) { return operations.read(actor(principal), merchantKey, requireAfterSaleUuid(id, "退款单")); },
      recheck(principal: IdentityPrincipal, id: string, key: string, note: string) {
        const actorId = actor(principal);
        if (typeof note !== "string" || note.trim().length < 8 || note.length > 500 || [...note].some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw Object.assign(new Error("请填写8至500字的退款核对说明"), { statusCode: 400, code: "ALIPAY_REFUND_RECHECK_NOTE_INVALID", expose: true });
        return operations.recheck(actorId, merchantKey, requireAfterSaleUuid(id, "退款单"), requireAfterSaleUuid(key, "幂等键"), note.trim());
      },
    }),
    scheduler: Object.freeze({ async runOnce(signal?: AbortSignal) {
      if (signal?.aborted) throw Object.assign(new Error("退款调度已停止"), { code: "ALIPAY_REFUND_COMMAND_STOPPED" });
      const lease = await operations.claim(merchantKey, workerId, leaseSeconds);
      if (!lease) return { status: "idle" as const };
      let outcome: AlipayRefundWorkOutcome;
      try {
        const result = await business.reconcile(lease.refundId, signal);
        outcome = { status: result.status === "succeeded" ? "completed" : result.status === "waiting" ? "retry_wait" : "needs_review", errorCode: result.status === "reconciliation_required" ? "ALIPAY_REFUND_CHANNEL_REVIEW_REQUIRED" : null };
      } catch (error) {
        const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
        if (code === "ALIPAY_REFUND_COMMAND_STOPPED") throw error; // Lease expiration permits later recovery.
        const retry = ["ALIPAY_REFUND_OUTCOME_UNKNOWN", "ALIPAY_REFUND_QUERY_UNCONFIRMED"].includes(code);
        outcome = { status: retry ? "retry_wait" : "needs_review", errorCode: retry ? code : "ALIPAY_REFUND_EXECUTION_REVIEW_REQUIRED" };
      }
      if (outcome.status === "retry_wait" && lease.attempt >= 12) outcome = { status: "needs_review", errorCode: "ALIPAY_REFUND_RETRY_BUDGET_EXHAUSTED" };
      await operations.finish(lease, outcome); // Persistence failures propagate; no false successful checkpoint.
      return { refundId: lease.refundId, ...outcome };
    } }),
  });
}
