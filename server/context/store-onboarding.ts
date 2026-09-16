import type { IdentityPrincipal } from "./account.ts";
import { managementAccountError, managementAccountId } from "./management-account.ts";
import type { StoreApplicationInput } from "./merchant-catalog.ts";

export function assertStoreApplicant(p: IdentityPrincipal) {
  if (p.accountDomain !== "store" || p.accountId !== managementAccountId("store", p.issuer, p.subject)) throw managementAccountError("请使用独立的店铺管理账号登录。");
  if (p.assuranceLevel !== "aal2") throw Object.assign(managementAccountError("请先完成双重验证。"), { code: "MFA_REQUIRED" });
}
export interface StoreOnboardingRepository {
  read(principal: IdentityPrincipal): Promise<unknown>;
  submit(principal: IdentityPrincipal, input: StoreApplicationInput, revision: string | null, key: string): Promise<unknown>;
}
