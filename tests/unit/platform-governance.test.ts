import { describe,expect,it } from "vitest";
import {
  assertPolicyIdempotencyKey,
  normalizeMerchantPolicyOptionQuery,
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

  it("normalizes bounded merchant option pages and pins continuation snapshots",()=>{
    expect(normalizeMerchantPolicyOptionQuery(new URLSearchParams())).toEqual({
      collection:"all",
      storeId:null,
      brandCursor:null,
      licenseCursor:null,
      checkedAt:null,
      limit:40,
    });
    const checkedAt="2026-09-01T02:03:04.005123Z";
    expect(normalizeMerchantPolicyOptionQuery(new URLSearchParams({
      collection:"brands",
      store_id:"a1000000-0000-4000-8000-000000000001",
      brand_cursor:"opaque-brand-cursor",
      checked_at:checkedAt,
      limit:"50",
    }))).toEqual({
      collection:"brands",
      storeId:"a1000000-0000-4000-8000-000000000001",
      brandCursor:"opaque-brand-cursor",
      licenseCursor:null,
      checkedAt,
      limit:50,
    });
  });

  it("rejects invalid merchant option bounds and cursor scope",()=>{
    for(const limit of ["0","1.5","51","abc"]){
      expect(()=>normalizeMerchantPolicyOptionQuery(new URLSearchParams({limit}))).toThrow(expect.objectContaining({code:"MERCHANT_POLICY_OPTION_LIMIT_INVALID"}));
    }
    expect(()=>normalizeMerchantPolicyOptionQuery(new URLSearchParams({brand_cursor:"cursor"}))).toThrow(expect.objectContaining({code:"MERCHANT_POLICY_OPTION_CHECKED_AT_REQUIRED"}));
    expect(()=>normalizeMerchantPolicyOptionQuery(new URLSearchParams({collection:"licenses",brand_cursor:"cursor",checked_at:"2026-09-01T00:00:00.000Z"}))).toThrow(expect.objectContaining({code:"MERCHANT_POLICY_OPTION_CURSOR_SCOPE_INVALID"}));
    expect(()=>normalizeMerchantPolicyOptionQuery(new URLSearchParams({checked_at:"09/01/2026"}))).toThrow(expect.objectContaining({code:"MERCHANT_POLICY_OPTION_CHECKED_AT_INVALID"}));
    expect(()=>normalizeMerchantPolicyOptionQuery(new URLSearchParams({store_id:"not-a-uuid"}))).toThrow();
  });
});
