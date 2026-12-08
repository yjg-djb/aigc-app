import type { IdentityPrincipal } from "../context/account.ts";
import { requireCommerceUuid } from "../context/commerce.ts";
import {
  normalizeOpenOrderConversation,
  normalizeStoreInboxBefore,
  normalizeStoreInboxListQuery,
  normalizeStoreInboxRead,
  normalizeStoreInboxReply,
  storeInboxError,
  type StoreInboxListResponse,
  type StoreInboxMessage,
  type StoreInboxMutation,
  type StoreInboxRepository,
  type StoreInboxThreadResponse,
} from "../context/store-inbox.ts";

function assertMerchantPrincipal(principal: IdentityPrincipal): void {
  if (principal.role !== "merchant" && principal.role !== "admin") {
    throw storeInboxError("当前账号没有商家权限", 403, "MERCHANT_ROLE_REQUIRED");
  }
}

export function createStoreInboxService(repository: StoreInboxRepository) {
  return {
    async listConversations(
      principal: IdentityPrincipal,
      query: { readonly filter?: unknown; readonly q?: unknown; readonly limit?: unknown },
    ): Promise<StoreInboxListResponse> {
      assertMerchantPrincipal(principal);
      return repository.listConversations(principal.accountId, normalizeStoreInboxListQuery(query));
    },

    async getThread(
      principal: IdentityPrincipal,
      conversationId: string,
      before: unknown,
    ): Promise<StoreInboxThreadResponse> {
      assertMerchantPrincipal(principal);
      return repository.getThread(
        principal.accountId,
        requireCommerceUuid(conversationId, "客服会话"),
        normalizeStoreInboxBefore(before),
      );
    },

    async sendReply(
      principal: IdentityPrincipal,
      conversationId: string,
      body: unknown,
      headerKey: unknown,
    ): Promise<StoreInboxMutation<StoreInboxMessage>> {
      assertMerchantPrincipal(principal);
      const parsed = normalizeStoreInboxReply(conversationId, body, headerKey);
      return repository.sendReply(principal.accountId, parsed.conversationId, parsed.text, parsed.key, parsed.fingerprint);
    },

    async markRead(
      principal: IdentityPrincipal,
      conversationId: string,
      body: unknown,
    ): Promise<{ readonly id: string; readonly read_sequence: number }> {
      assertMerchantPrincipal(principal);
      const parsed = normalizeStoreInboxRead(conversationId, body);
      return repository.markRead(principal.accountId, parsed.conversationId, parsed.throughSequence);
    },

    async openOrderConversation(
      principal: IdentityPrincipal,
      body: unknown,
      headerKey: unknown,
    ): Promise<StoreInboxMutation<{ readonly id: string }>> {
      assertMerchantPrincipal(principal);
      const parsed = normalizeOpenOrderConversation(body, headerKey);
      return repository.openOrderConversation(principal.accountId, parsed.orderId, parsed.key, parsed.fingerprint);
    },
  };
}

export type StoreInboxService = ReturnType<typeof createStoreInboxService>;
