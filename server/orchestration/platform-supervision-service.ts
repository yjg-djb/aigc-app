import type { IdentityPrincipal } from "../context/account.ts";
import { governanceError, requireGovernanceUuid, type PlatformGovernanceRepository } from "../context/platform-governance.ts";
import { supervisionMutation, supervisionQuery, type PlatformSupervisionRepository } from "../context/platform-supervision.ts";
import { createPlatformAuthorizer } from "./platform-authorizer.ts";
export function createPlatformSupervisionService(repository: PlatformSupervisionRepository, platform: PlatformGovernanceRepository, limitsOnly = false) {
  const { authorize } = createPlatformAuthorizer(platform);
  return {
    async contentSettings(principal: IdentityPrincipal) { await authorize(principal, "platform.content.read"); return repository.contentSettings(); },
    async updateContentSettings(principal: IdentityPrincipal, body: unknown, header: unknown) {
      await authorize(principal, "platform.content.configure");
      const value = body && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : {};
      const reason = String(value.reason || "").trim(), version = Number(value.expected_version), key = requireGovernanceUuid(value.idempotency_key, "幂等键");
      if (header !== key || typeof value.require_publication_review !== "boolean" || !Number.isSafeInteger(version) || version < 1 || reason.length < 4 || reason.length > 500) throw governanceError("审核规则、版本或操作原因无效");
      return repository.updateContentSettings(principal.accountId, value.require_publication_review, version, reason, key);
    },
    async users(principal: IdentityPrincipal, search: URLSearchParams) { await authorize(principal, "platform.users.read"); return repository.users(supervisionQuery(search)); },
    async user(principal: IdentityPrincipal, id: string) { await authorize(principal, "platform.users.read"); return repository.user(requireGovernanceUuid(id, "用户")); },
    async publications(principal: IdentityPrincipal, search: URLSearchParams) { await authorize(principal, "platform.content.read"); return repository.publications(supervisionQuery(search)); },
    async mutate(principal: IdentityPrincipal, id: string, body: unknown, header: unknown) {
      const input = supervisionMutation(body,limitsOnly), target = requireGovernanceUuid(id, "用户");
      await authorize(principal, input.action === "quota" ? "platform.ai.manage" : "platform.users.manage");
      if (header !== input.key) throw governanceError("请求头与请求体幂等键不一致");
      if (target === principal.accountId && input.action !== "quota") throw governanceError("不能停用或恢复当前管理账号", 409);
      return repository.mutate(principal.accountId, target, input);
    },
  };
}
