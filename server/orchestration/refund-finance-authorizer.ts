import { requirePlatformAdmin, type IdentityPrincipal } from "../context/account.ts";
import { assertPermission, governanceError, type PlatformGovernanceRepository } from "../context/platform-governance.ts";

export type RefundFinanceRepository = Pick<PlatformGovernanceRepository, "access">;

/** Read current grants on every request, including replays. Never bootstrap roles here. */
export function createRefundFinanceAuthorizer(platform?: RefundFinanceRepository) {
  return async (principal: IdentityPrincipal, action: "read" | "manage"): Promise<void> => {
    requirePlatformAdmin(principal);
    if (!platform) throw governanceError("退款财务权限服务尚未配置", 503, "REFUND_FINANCE_AUTHORIZATION_REQUIRED");
    const accountId = principal.accountId;
    const access = await platform.access(accountId);
    if (access.userId !== accountId) throw governanceError("退款财务授权账号不匹配", 403, "PLATFORM_PERMISSION_DENIED");
    assertPermission(access, `platform.finance.${action}`);
  };
}
