import type { IdentityPrincipal } from "../context/account.ts";
import { contentFingerprint, requireContentKey, requireContentUuid } from "../context/content-community.ts";
import type { PlatformGovernanceRepository } from "../context/platform-governance.ts";
import {
  normalizeCreateOrderReviewInput,
  normalizeMerchantOrderReviewListQuery,
  normalizeMerchantReviewReplyInput,
  normalizeOrderReviewListQuery,
  normalizeOrderReviewModerationInput,
  normalizeOrderReviewModerationQueueQuery,
  orderReviewError,
  type MerchantOrderReviewItem,
  type MerchantOrderReviewsPage,
  type OrderReviewModerationQueuePage,
  type OrderReviewMutationResult,
  type OrderReviewsPage,
  type OrderReviewsRepository,
} from "../context/order-reviews.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";

export function createOrderReviewsService(
  repository: OrderReviewsRepository,
  platform?: PlatformGovernanceRepository,
) {
  const platformAuthorizer = platform ? createPlatformAuthorizer(platform) : null;

  async function authorizeAdmin(principal: IdentityPrincipal, permission: "platform.content.read" | "platform.content.moderate"): Promise<void> {
    if (!platformAuthorizer) {
      throw orderReviewError("平台评价审核授权服务不可用", 503, "ORDER_REVIEW_PLATFORM_AUTHORIZER_UNAVAILABLE");
    }
    await platformAuthorizer.authorize(principal, permission);
  }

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

    async listModerationQueue(
      principal: IdentityPrincipal,
      query: { readonly status?: unknown; readonly cursor?: unknown; readonly limit?: unknown },
    ): Promise<OrderReviewModerationQueuePage> {
      await authorizeAdmin(principal, "platform.content.read");
      if (!repository.listModerationQueue) {
        throw orderReviewError("评价审核队列服务暂未启用", 503, "ORDER_REVIEW_MODERATION_UNAVAILABLE");
      }
      const normalized = normalizeOrderReviewModerationQueueQuery(query, principal.accountId);
      const page = await repository.listModerationQueue(principal.accountId, normalized);
      return {
        items: page.items,
        has_more: Boolean(page.nextCursor),
        next_cursor: page.nextCursor,
      };
    },

    async moderateReview(
      principal: IdentityPrincipal,
      rawReviewId: string,
      body: unknown,
      headerKey: unknown,
    ): Promise<OrderReviewMutationResult> {
      await authorizeAdmin(principal, "platform.content.moderate");
      if (!repository.moderateReview) {
        throw orderReviewError("评价审核处理服务暂未启用", 503, "ORDER_REVIEW_MODERATION_UNAVAILABLE");
      }
      const reviewId = requireContentUuid(rawReviewId, "评价");
      const parsed = normalizeOrderReviewModerationInput(body);
      const normalizedHeaderKey = requireContentKey(headerKey);
      if (parsed.bodyKey !== normalizedHeaderKey) {
        throw orderReviewError("请求头与请求体的幂等键不一致", 400, "ORDER_REVIEW_IDEMPOTENCY_KEY_MISMATCH");
      }
      return repository.moderateReview(
        principal.accountId,
        reviewId,
        parsed.action,
        parsed.reason,
        normalizedHeaderKey,
        contentFingerprint({ reviewId, action: parsed.action, reason: parsed.reason }),
      );
    },

    async listMerchantReviews(
      principal: IdentityPrincipal,
      query: { readonly filter?: unknown; readonly limit?: unknown },
    ): Promise<MerchantOrderReviewsPage> {
      if (principal.role !== "merchant" && principal.role !== "admin") {
        throw orderReviewError("当前账号没有商家权限", 403, "MERCHANT_ROLE_REQUIRED");
      }
      if (!repository.listMerchantReviews) {
        throw orderReviewError("店铺评价读取服务暂未启用", 503, "ORDER_REVIEW_MERCHANT_UNAVAILABLE");
      }
      return repository.listMerchantReviews(principal.accountId, normalizeMerchantOrderReviewListQuery(query));
    },

    async replyMerchantReview(
      principal: IdentityPrincipal,
      rawReviewId: string,
      body: unknown,
      headerKey: unknown,
    ): Promise<{ readonly item: MerchantOrderReviewItem; readonly replayed: boolean }> {
      if (principal.role !== "merchant" && principal.role !== "admin") {
        throw orderReviewError("当前账号没有商家权限", 403, "MERCHANT_ROLE_REQUIRED");
      }
      if (!repository.replyMerchantReview) {
        throw orderReviewError("店铺评价回复服务暂未启用", 503, "ORDER_REVIEW_MERCHANT_UNAVAILABLE");
      }
      const reviewId = requireContentUuid(rawReviewId, "评价");
      const parsed = normalizeMerchantReviewReplyInput(body, headerKey);
      return repository.replyMerchantReview(principal.accountId, reviewId, parsed.reply, parsed.key);
    },
  };
}

export type OrderReviewsService = ReturnType<typeof createOrderReviewsService>;
