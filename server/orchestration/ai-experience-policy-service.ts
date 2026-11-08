import type { IdentityPrincipal } from "../context/account.ts";
import { captureExperienceCommand, type ExperiencePolicyRepository } from "../context/ai-experience-policy.ts";
import type { PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";
export function createExperiencePolicyService(repository: ExperiencePolicyRepository, platform: PlatformGovernanceRepository) {
  const { authorize } = createPlatformAuthorizer(platform);
  return {
    async read(principal: IdentityPrincipal) {
      await authorize(principal, "platform.ai.read");
      return repository.read();
    },
    async update(principal: IdentityPrincipal, body: unknown, header: unknown) {
      // A reader cannot use invalid input to discover configuration state.
      await authorize(principal, "platform.ai.read");
      const command = captureExperienceCommand(body, header);
      await authorize(principal, ["publish", "cancel_scheduled"].includes(command.action) ? "platform.ai.policy.publish" : "platform.ai.policy.edit");
      return repository.execute(principal.accountId, command);
    },
  };
}
