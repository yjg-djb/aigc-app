import type { IdentityPrincipal } from "../context/account.ts";
import type { ManagementDashboardRepository } from "../context/management-dashboard.ts";
import { merchantCatalogError, requireMerchantUuid } from "../context/merchant-catalog.ts";

export function createManagementDashboardService(repository: ManagementDashboardRepository) {
  return {
    async merchant(principal: IdentityPrincipal, storeId: string | null) {
      if (principal.role !== "merchant" && principal.role !== "admin") {
        throw merchantCatalogError("当前账号没有店铺管理权限", 403, "MERCHANT_ROLE_REQUIRED");
      }
      return repository.readMerchant(principal.accountId, storeId ? requireMerchantUuid(storeId, "店铺") : null);
    },
  };
}
