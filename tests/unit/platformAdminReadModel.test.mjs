import { describe,expect,it } from "vitest";

import {
  buildPlatformOverviewFromCollections,
  platformOverviewMetricsRecord,
  platformRoleAssignmentMatchesScope,
  platformRoleAssignmentRecord,
  platformTakeoverEligibilityRecord,
  platformTakeoverPlanMatchesScope,
  platformTakeoverPlanRecord,
} from "../../server/services/platform-admin-read-model.mjs";

const checkedAt="2026-07-31T14:00:00.000Z";

describe("platform overview and administrator local read projections",() => {
  it("counts complete local collections without a 5,000-row ceiling",() => {
    const products=Array.from({ length:6_021 },(_,index) => ({ status:index < 5_777 ? "pending_review" : "active" }));
    const overview=buildPlatformOverviewFromCollections({
      stores:[
        { status:"pending" },
        { status:"active",qualification_expires_at:"2026-08-15T14:00:00.000Z" },
        { status:"disabled" },
      ],
      products,
      orders:[{ status:"paid" },{ status:"completed" }],
      afterSales:[{ status:"pending_platform" },{ status:"rejected" }],
      adjustments:[{ status:"pending_review" }],
      generations:[{ status:"failed" },{ status:"succeeded" }],
      contentReports:[{ status:"under_review" }],
    },Date.parse(checkedAt));

    expect(overview.catalog.pendingReview).toBe(5_777);
    expect(overview.merchants).toEqual({ pending:1,active:1,disabled:1,qualificationExpiring:1 });
    expect(overview).toMatchObject({ orders:{ operating:1 },afterSales:{ open:1 },finance:{ exceptions:1 },content:{ pendingReports:1 },ai:{ failedJobs:1 } });
  });

  it("maps database aggregate strings into the existing dashboard contract",() => {
    expect(platformOverviewMetricsRecord({
      generated_at:checkedAt,
      merchants_pending:"4",merchants_active:28,merchants_disabled:2,merchants_qualification_expiring:3,
      catalog_pending_review:7,orders_operating:16,after_sales_open:5,finance_exceptions:2,
      content_pending_reports:6,ai_failed_jobs:1,
    })).toEqual({
      generatedAt:checkedAt,
      merchants:{ pending:4,active:28,disabled:2,qualificationExpiring:3 },
      catalog:{ pendingReview:7 },orders:{ operating:16 },afterSales:{ open:5 },finance:{ exceptions:2 },content:{ pendingReports:6 },ai:{ failedJobs:1 },
    });
  });

  it("whitelists role fields and classifies active expiry against one checked time",() => {
    const item=platformRoleAssignmentRecord({
      id:"role-1",user_id:"user-1",role:"catalog_reviewer",status:"active",reason:"商品审核轮班",
      expires_at:"2026-07-31T13:59:59.000Z",created_at:"2026-07-30T08:00:00.000Z",revoked_at:null,
      assigned_by:"private-actor",profile_summary:{ display_name:"审核员 A",avatar_url:null,email:"private@example.com" },
    });
    expect(item).toEqual({
      id:"role-1",user_id:"user-1",role:"catalog_reviewer",status:"active",reason:"商品审核轮班",
      expires_at:"2026-07-31T13:59:59.000Z",created_at:"2026-07-30T08:00:00.000Z",revoked_at:null,
      profiles:{ display_name:"审核员 A",avatar_url:null },
    });
    expect(platformRoleAssignmentMatchesScope(item,"expired",checkedAt)).toBe(true);
    expect(platformRoleAssignmentMatchesScope(item,"effective",checkedAt)).toBe(false);
    expect(JSON.stringify(item)).not.toMatch(/assigned_by|private-actor|email|private@example/);
  });

  it("whitelists takeover fields and classifies lifecycle status against one checked time",() => {
    const row={
      id:"takeover-1",candidate_user_id:"candidate-1",status:"armed",token_last4:"A_9z",
      reason:"平台主管理负责人不可用时受控接管",expires_at:"2026-07-31T15:00:00.000Z",
      created_at:"2026-07-30T08:00:00.000Z",activated_at:null,revoked_at:null,
      token_hash:"must-not-leak",created_by:"private-creator",activated_by:"private-actor",
      profile_summary:{ display_name:"备用管理员",avatar_url:null,email:"private@example.com" },
    };
    const item=platformTakeoverPlanRecord(row);
    expect(item).toEqual({
      id:"takeover-1",candidate_user_id:"candidate-1",status:"armed",token_last4:"A_9z",
      reason:"平台主管理负责人不可用时受控接管",expires_at:"2026-07-31T15:00:00.000Z",
      created_at:"2026-07-30T08:00:00.000Z",activated_at:null,revoked_at:null,
      profiles:{ display_name:"备用管理员",avatar_url:null },
    });
    expect(platformTakeoverPlanMatchesScope(item,"available",checkedAt)).toBe(true);
    expect(platformTakeoverPlanMatchesScope(item,"expired",checkedAt)).toBe(false);
    expect(platformTakeoverPlanMatchesScope({ ...item,expires_at:"2026-07-31T13:00:00.000Z" },"expired",checkedAt)).toBe(true);
    expect(JSON.stringify(item)).not.toMatch(/token_hash|created_by|activated_by|private|email/);
  });

  it("rejects stale eligibility rows and omits the candidate identifier",() => {
    const available=platformTakeoverEligibilityRecord({
      id:"takeover-2",status:"armed",token_last4:"Q9_x",reason:"备用接管资格",
      expires_at:"2026-07-31T15:00:00.000Z",created_at:"2026-07-30T08:00:00.000Z",
      candidate_user_id:"must-not-leak",token_hash:"must-not-leak",
    },checkedAt);
    expect(available).toEqual({
      id:"takeover-2",status:"armed",token_last4:"Q9_x",reason:"备用接管资格",
      expires_at:"2026-07-31T15:00:00.000Z",created_at:"2026-07-30T08:00:00.000Z",
    });
    expect(JSON.stringify(available)).not.toMatch(/candidate_user_id|token_hash|must-not-leak/);
    expect(() => platformTakeoverEligibilityRecord({ ...available,expires_at:"2026-07-31T13:00:00.000Z" },checkedAt))
      .toThrow("备用接管资格数据已失效");
  });
});
