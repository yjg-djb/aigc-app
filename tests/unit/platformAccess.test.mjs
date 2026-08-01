import { describe, expect, it } from "vitest";

import {
  assertPlatformPermission,
  hasPlatformPermission,
  permissionsForPlatformRoles,
} from "../../server/services/platform-access.mjs";

describe("platform administrator RBAC", () => {
  it("combines scoped roles without granting unrelated write permissions", () => {
    const permissions = permissionsForPlatformRoles(["merchant_reviewer", "auditor"]);
    expect(permissions).toContain("platform.merchant.review");
    expect(permissions).toContain("platform.finance.read");
    expect(permissions).not.toContain("platform.finance.manage");
    expect(permissions).toContain("platform.after_sales.read");
    expect(permissions).toContain("platform.observability.read");
  });

  it("separates catalog review and governance duties", () => {
    const reviewer = permissionsForPlatformRoles(["catalog_reviewer"]);
    const operator = permissionsForPlatformRoles(["catalog_operator"]);
    expect(reviewer).toContain("platform.catalog.review");
    expect(reviewer).toContain("platform.policy.read");
    expect(reviewer).not.toContain("platform.catalog.manage");
    expect(reviewer).not.toContain("platform.policy.manage");
    expect(operator).toContain("platform.catalog.manage");
    expect(operator).toContain("platform.policy.manage");
    expect(operator).toContain("platform.market.manage");
    expect(operator).toContain("platform.market.publish");
    expect(operator).not.toContain("platform.catalog.review");
  });

  it("lets a super administrator satisfy every permission", () => {
    const access = { permissions:permissionsForPlatformRoles(["super_admin"]) };
    expect(hasPlatformPermission(access, "platform.ai.manage")).toBe(true);
    expect(() => assertPlatformPermission(access, "platform.finance.manage")).not.toThrow();
  });

  it("lets AI operators and auditors read experience telemetry without broad finance writes", () => {
    const aiOperator = permissionsForPlatformRoles(["ai_operator"]);
    const auditor = permissionsForPlatformRoles(["auditor"]);
    expect(aiOperator).toContain("platform.observability.read");
    expect(aiOperator).toContain("platform.observability.manage");
    expect(auditor).toContain("platform.observability.read");
    expect(auditor).not.toContain("platform.observability.manage");
    expect(aiOperator).not.toContain("platform.finance.manage");
    expect(auditor).not.toContain("platform.ai.manage");
  });

  it("fails closed with a stable authorization code", () => {
    expect(() => assertPlatformPermission(
      { permissions:["platform.catalog.read"] },
      "platform.catalog.manage",
    )).toThrowError(expect.objectContaining({
      code:"PLATFORM_PERMISSION_DENIED",
      statusCode:403,
    }));
  });
});
