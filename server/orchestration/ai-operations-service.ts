import type { IdentityPrincipal } from "../context/account.ts";
import { captureAiOperationsUpdate, type AiOperationsRepository } from "../context/ai-operations.ts";
import { governanceError, type PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";

export function createAiOperationsService(repository: AiOperationsRepository, platform: PlatformGovernanceRepository, runtimeEnabled: boolean) {
  const { authorize } = createPlatformAuthorizer(platform);
  return {
    async read(principal: IdentityPrincipal) {
      await authorize(principal,"platform.ai.read");
      if(!runtimeEnabled)return {available:false,code:"AI_OPERATIONS_DEPLOYMENT_REQUIRED",message:"AI 持续服务管理尚未部署，当前设置未生效"};
      return { available:true,...await repository.read() as object };
    },
    async update(principal: IdentityPrincipal, body: unknown, header: unknown) {
      await authorize(principal,"platform.ai.manage");
      if(!runtimeEnabled)throw governanceError("AI 持续服务管理尚未部署",503,"AI_OPERATIONS_DEPLOYMENT_REQUIRED");
      return repository.update(principal.accountId,captureAiOperationsUpdate(body,header));
    },
  };
}
