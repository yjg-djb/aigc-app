import type { IdentityPrincipal } from "../context/account.ts";
import { requireAfterSaleUuid } from "../context/after-sales.ts";
import { normalizeRefundItemAllocation, normalizeRefundItemAllocationReview, type RefundItemAllocationRepository } from "../context/refund-item-allocation.ts";
import { createRefundFinanceAuthorizer, type RefundFinanceRepository } from "./refund-finance-authorizer.ts";

export function createRefundItemAllocationService(repository: RefundItemAllocationRepository, finance?: RefundFinanceRepository) {
  const authorize = createRefundFinanceAuthorizer(finance);
  return {
    async readRefund(principal: IdentityPrincipal, id: unknown) { await authorize(principal, "read"); return repository.readRefund(requireAfterSaleUuid(id, "退款")); },
    async get(principal: IdentityPrincipal, id: unknown) { await authorize(principal, "read"); return repository.get(requireAfterSaleUuid(id, "金额分配")); },
    async propose(principal: IdentityPrincipal, id: unknown, body: unknown, key: unknown) {
      await authorize(principal, "manage"); return repository.propose(principal.accountId, requireAfterSaleUuid(id, "退款"), normalizeRefundItemAllocation(body, key));
    },
    async review(principal: IdentityPrincipal, id: unknown, body: unknown, key: unknown) {
      await authorize(principal, "manage"); return repository.review(principal.accountId, requireAfterSaleUuid(id, "金额分配"), normalizeRefundItemAllocationReview(body, key));
    },
  };
}
export type RefundItemAllocationService = ReturnType<typeof createRefundItemAllocationService>;
