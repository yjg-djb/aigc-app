import { assertStoreApplicant, type StoreOnboardingRepository } from "../context/store-onboarding.ts";
import { merchantCatalogError, normalizeStoreApplication, requireMerchantUuid } from "../context/merchant-catalog.ts";
import type { IdentityPrincipal } from "../context/account.ts";

export function createStoreOnboardingService(repository: StoreOnboardingRepository) {
  return {
    read(p: IdentityPrincipal) { assertStoreApplicant(p); return repository.read(p); },
    submit(p: IdentityPrincipal, body: unknown, key: unknown) {
      assertStoreApplicant(p);
      if (!body || typeof body !== "object" || Array.isArray(body)) throw merchantCatalogError("请检查入驻信息。");
      const input = body as Record<string, unknown>;
      if (Object.keys(input).some(k => !["name", "store_type", "logo_url", "description", "entity_type", "entity_name", "credit_code", "legal_rep_name", "license_file_id", "return_address", "contact_name", "contact_phone", "product_categories", "accept_agreement", "expected_revision"].includes(k))) throw merchantCatalogError("入驻信息包含不支持的字段。");
      if (input.expected_revision !== null && (typeof input.expected_revision !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/u.test(input.expected_revision))) throw merchantCatalogError("请刷新入驻申请后重试。");
      return repository.submit(p, normalizeStoreApplication(input), input.expected_revision as string | null, requireMerchantUuid(key, "本次提交标识"));
    },
  };
}
