import type { IdentityPrincipal } from "../context/account.ts";
import { requireContentKey, requireContentUuid } from "../context/content-community.ts";
import {
  normalizeCreateOrderReviewInput,
  normalizeOrderReviewListQuery,
  orderReviewError,
  type OrderReviewMutationResult,
  type OrderReviewsPage,
  type OrderReviewsRepository,
} from "../context/order-reviews.ts";

export function createOrderReviewsService(repository: OrderReviewsRepository) {
  return {
    async listReviews(
      principal: IdentityPrincipal,
      query: { readonly tab?: unknown; readonly orderId?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
    ): Promise<OrderReviewsPage> {
      const normalized = normalizeOrderReviewListQuery(query, principal.accountId);
      const page = normalized.tab === "pending"
        ? await repository.listPending(principal.accountId, { orderId: normalized.orderId, cursor: normalized.cursor, limit: normalized.limit })
        : await repository.listSubmitted(principal.accountId, { orderId: normalized.orderId, cursor: normalized.cursor, limit: normalized.limit });
      return {
        tab: normalized.tab,
        items: page.items,
        counts: page.counts,
        next_cursor: page.nextCursor,
      };
    },

    async createReview(
      principal: IdentityPrincipal,
      rawOrderId: string,
      body: unknown,
      headerKey: unknown,
    ): Promise<OrderReviewMutationResult> {
      const orderId = requireContentUuid(rawOrderId, "订单");
      const parsed = normalizeCreateOrderReviewInput(body);
      const normalizedHeaderKey = requireContentKey(headerKey);
      if (parsed.bodyKey !== normalizedHeaderKey) {
        throw orderReviewError("请求头与请求体的幂等键不一致", 400, "ORDER_REVIEW_IDEMPOTENCY_KEY_MISMATCH");
      }
      return repository.createReview(
        principal.accountId,
        orderId,
        parsed.input,
        normalizedHeaderKey,
        parsed.fingerprint,
        parsed.decision,
      );
    },
  };
}

export type OrderReviewsService = ReturnType<typeof createOrderReviewsService>;
