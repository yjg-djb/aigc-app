import type { IdentityPrincipal } from "../context/account.ts";
import {
  decodeViewingHistoryCursor,
  encodeViewingHistoryCursor,
  normalizeViewingHistoryLimit,
  optionalViewingType,
  requireViewingResourceId,
  requireViewingType,
  type ViewingHistoryRepository,
} from "../context/viewing-history.ts";

export function createViewingHistoryService(repository: ViewingHistoryRepository) {
  return {
    /** Idempotent: a repeated view only moves the item to the top. A hidden resource is not recorded. */
    async record(principal: IdentityPrincipal, typeInput: unknown, idInput: unknown) {
      const type = requireViewingType(typeInput), id = requireViewingResourceId(idInput);
      await repository.ensurePrincipal(principal);
      return { type, id, recorded: await repository.record(principal.accountId, type, id) };
    },
    async list(principal: IdentityPrincipal, query: { readonly type: unknown; readonly cursor: unknown; readonly limit: unknown }) {
      const type = optionalViewingType(query.type), limit = normalizeViewingHistoryLimit(query.limit);
      const cursor = decodeViewingHistoryCursor(query.cursor, principal.accountId, type);
      await repository.ensurePrincipal(principal);
      const page = await repository.list(principal.accountId, type, cursor, limit);
      return { items: page.items, next_cursor: page.next ? encodeViewingHistoryCursor(page.next, principal.accountId, type) : null };
    },
    async remove(principal: IdentityPrincipal, typeInput: unknown, idInput: unknown) {
      const type = requireViewingType(typeInput), id = requireViewingResourceId(idInput);
      await repository.ensurePrincipal(principal);
      return { type, id, removed: await repository.remove(principal.accountId, type, id) };
    },
    async clear(principal: IdentityPrincipal) {
      await repository.ensurePrincipal(principal);
      return { cleared: await repository.clear(principal.accountId) };
    },
  };
}
export type ViewingHistoryService = ReturnType<typeof createViewingHistoryService>;
