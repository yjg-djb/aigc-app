import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { assertPermission, governanceError, type PlatformGovernanceRepository } from "../context/platform-governance.ts";

/** Current after-sales grants own inventory compensation; finance grants alone do not. */
export function createRefundInventoryAuthorizer(platform?: Pick<PlatformGovernanceRepository, "access">) {
  return async (principal: IdentityPrincipal, action: "read" | "manage"): Promise<void> => {
    requirePlatformAdmin(principal);
    if (!platform) throw governanceError("退款库存售后权限服务尚未配置", 503, "REFUND_INVENTORY_AUTHORIZATION_REQUIRED");
    const access = await platform.access(principal.accountId);
    if (access.userId !== principal.accountId || access.source !== "postgres") throw governanceError("退款库存授权账号或来源不匹配", 403, "PLATFORM_PERMISSION_DENIED");
    assertPermission(access, `platform.after_sales.${action}`);
  };
}
