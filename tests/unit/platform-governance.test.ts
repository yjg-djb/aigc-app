import { describe,expect,it } from "vitest";
import {
  assertPolicyIdempotencyKey,
  normalizePolicyCreate,
  permissionsFor,
  sanitizeAudit,
} from "../../server/context/platform-governance.ts";

describe("platform governance context",()=>{
  it("expands only the permissions assigned to each platform role",()=>{
    const permissions=permissionsFor(["auditor","finance_operator"]);
    expect(permissions).toContain("platform.audit.read");
    expect(permissions).toContain("platform.finance.manage");
    expect(permissions).not.toContain("platform.roles.manage");
  });

  it("redacts credentials recursively from immutable audit views",()=>{
    expect(sanitizeAudit({token:"raw-token",nested:{authorization:"Bearer secret",safe:"visible"}})).toEqual({
      token:"[redacted]",
      nested:{authorization:"[redacted]",safe:"visible"},
    });
  });

  it("requires an explicit idempotency key for policy mutations",()=>{
    expect(()=>assertPolicyIdempotencyKey(normalizePolicyCreate("rules",{
      resource_id:"a1000000-0000-4000-8000-000000000001",
      term:"forbidden",
      match_mode:"contains",
      scopes:["content"],
      decision:"review",
      reason:"Create moderation rule",
    }))).toThrow();
  });
});
