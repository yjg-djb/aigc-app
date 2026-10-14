import type { IdentityPrincipal } from "../context/account.ts";
import { categoryFingerprint, normalizeCategoryCreate, normalizeCategoryUpdate, requireCategoryUuid, type CategoryGovernanceRepository } from "../context/category-governance.ts";
import type { PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";

/** Platform product category management: catalog.read to list, catalog.manage (AAL2, re-read per request) to change. */
export function createCategoryGovernanceService(repository: CategoryGovernanceRepository, platform: PlatformGovernanceRepository) {
  const { authorize } = createPlatformAuthorizer(platform);
  return {
    async list(principal: IdentityPrincipal) { await authorize(principal, "platform.catalog.read"); return { items: await repository.listCategories() }; },
    async create(principal: IdentityPrincipal, body: unknown, header: unknown) {
      await authorize(principal, "platform.catalog.manage"); const input = normalizeCategoryCreate(body, header);
      return repository.createCategory(principal.accountId, input, categoryFingerprint({ op: "create", ...input, idempotencyKey: undefined }));
    },
    async update(principal: IdentityPrincipal, idValue: string, body: unknown, header: unknown) {
      await authorize(principal, "platform.catalog.manage"); const id = requireCategoryUuid(idValue, "分类编号"), input = normalizeCategoryUpdate(body, header);
      return repository.updateCategory(principal.accountId, id, input, categoryFingerprint({ op: "update", id, ...input, idempotencyKey: undefined }));
    },
  };
}
export type CategoryGovernanceService = ReturnType<typeof createCategoryGovernanceService>;
