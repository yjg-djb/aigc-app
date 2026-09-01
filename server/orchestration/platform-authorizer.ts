import type { IdentityPrincipal } from "../context/account.ts";
import { assertPermission,governanceError,type PlatformAccess,type PlatformGovernanceRepository } from "../context/platform-governance.ts";

export function createPlatformAuthorizer(repository:PlatformGovernanceRepository){
  async function prepare(principal:IdentityPrincipal):Promise<void>{
    await repository.ensurePrincipal(principal);
    if(principal.assuranceLevel!=="aal2")throw governanceError("平台管理操作需要双重验证",403,"AAL2_REQUIRED");
  }
  async function authorize(principal:IdentityPrincipal,permission:string):Promise<PlatformAccess>{
    await prepare(principal);
    const access=await repository.access(principal.accountId);
    assertPermission(access,permission);
    return access;
  }
  return{prepare,authorize};
}

export type PlatformAuthorizer=ReturnType<typeof createPlatformAuthorizer>;
