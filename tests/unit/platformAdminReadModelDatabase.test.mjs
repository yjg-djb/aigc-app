import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const auth=vi.hoisted(() => ({ requirePlatformPermission:vi.fn(),requirePlatformAdmin:vi.fn() }));
const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),writeLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/auth.mjs",() => auth);
vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),configured:{ database:true },PRESENTATION_DEMO_ENABLED:false,
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handlePlatformAdminRoutes } from "../../server/routes/platform-admin.mjs";

function id(index) { return `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`; }
function roleRow(index,overrides={}) {
  return {
    id:id(index),user_id:id(100 + index),role:"catalog_reviewer",status:"active",reason:"商品审核轮班",
    expires_at:"2026-12-31T15:59:59.000Z",created_at:new Date(Date.UTC(2026,6,31,12)-index * 60_000).toISOString(),revoked_at:null,
    profile_summary:{ display_name:`审核员 ${index}`,avatar_url:null,email:"must-not-leak@example.com" },assigned_by:"must-not-leak",...overrides,
  };
}
function takeoverRow(index,overrides={}) {
  return {
    id:id(200 + index),candidate_user_id:id(300 + index),status:"armed",token_last4:`A0${index}z`.slice(-4),
    reason:"平台主管理负责人不可用时受控接管",expires_at:"2026-12-31T15:59:59.000Z",
    created_at:new Date(Date.UTC(2026,6,31,12)-index * 60_000).toISOString(),activated_at:null,revoked_at:null,
    profile_summary:{ display_name:`备用管理员 ${index}`,avatar_url:null,email:"must-not-leak@example.com" },
    token_hash:"must-not-leak",created_by:"must-not-leak",activated_by:"must-not-leak",revoked_by:"must-not-leak",...overrides,
  };
}
function recorder() {
  let status=null,payload=null;
  return { response:{ writeHead(next) { status=next; },end(body) { payload=JSON.parse(body); } },result:() => ({ status,payload }) };
}
function request(body) { const value=Readable.from([Buffer.from(JSON.stringify(body))]);value.method="POST";return value; }

describe("database platform overview and administrator role read boundaries",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requirePlatformPermission.mockResolvedValue({ user:{ id:id(999) },access:{} });
    auth.requirePlatformAdmin.mockResolvedValue({ id:id(998) });
  });

  it("loads exact platform counts through one aggregate RPC and no business-table reads",async () => {
    repository.supabaseRequest.mockResolvedValueOnce([{
      generated_at:"2026-07-31T14:00:00.000Z",merchants_pending:4,merchants_active:28,merchants_disabled:2,
      merchants_qualification_expiring:3,catalog_pending_review:7,orders_operating:16,after_sales_open:5,
      finance_exceptions:2,content_pending_reports:6,ai_failed_jobs:1,
    }]);
    const response=recorder();
    await handlePlatformAdminRoutes({ method:"GET" },response.response,new URL("http://localhost/api/admin/overview"));

    expect(repository.supabaseRequest).toHaveBeenCalledOnce();
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/get_platform_overview_metrics_v1",{ method:"POST",body:{} });
    expect(response.result()).toMatchObject({ status:200,payload:{ merchants:{ pending:4 },catalog:{ pendingReview:7 } } });
  });

  it("uses bounded role pages and rejects a cursor from another status scope",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([roleRow(1),roleRow(2),roleRow(3)])
      .mockResolvedValueOnce([roleRow(3)]);
    const first=recorder();
    await handlePlatformAdminRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/roles?scope=effective&limit=2"));

    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/list_platform_admin_role_assignments_v1",{
      method:"POST",body:expect.objectContaining({ p_scope:"effective",p_before_at:null,p_before_id:null,p_limit:3 }),
    });
    expect(first.result()).toMatchObject({ status:200,payload:{ has_more:true } });
    expect(first.result().payload.items).toHaveLength(2);
    expect(JSON.stringify(first.result().payload)).not.toMatch(/assigned_by|must-not-leak|email/);

    const second=recorder();
    await handlePlatformAdminRoutes(
      { method:"GET" },second.response,
      new URL(`http://localhost/api/admin/roles?scope=effective&limit=2&checked_at=${encodeURIComponent(first.result().payload.checked_at)}&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    );
    expect(repository.supabaseRequest).toHaveBeenLastCalledWith("rpc/list_platform_admin_role_assignments_v1",{
      method:"POST",body:expect.objectContaining({
        p_scope:"effective",p_checked_at:first.result().payload.checked_at,
        p_before_at:roleRow(2).created_at,p_before_id:id(2),p_limit:3,
      }),
    });

    await expect(handlePlatformAdminRoutes(
      { method:"GET" },recorder().response,
      new URL(`http://localhost/api/admin/roles?scope=revoked&limit=2&checked_at=${encodeURIComponent(first.result().payload.checked_at)}&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    )).rejects.toMatchObject({ statusCode:400,code:"PLATFORM_QUEUE_CURSOR_INVALID" });
    expect(repository.supabaseRequest).toHaveBeenCalledTimes(2);
  });

  it("returns the controlled single-assignment detail after a role mutation",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce(id(1))
      .mockResolvedValueOnce([roleRow(1)]);
    const response=recorder();
    await handlePlatformAdminRoutes(request({
      action:"assign",user_id:id(101),role:"catalog_reviewer",reason:"商品审核轮班",
      expires_at:"2026-12-31T15:59:59.000Z",idempotency_key:id(901),
    }),response.response,new URL("http://localhost/api/admin/roles"));

    expect(repository.supabaseRequest.mock.calls.map(call => call[0])).toEqual([
      "rpc/change_platform_admin_role_idempotent","rpc/get_platform_admin_role_assignment_v1",
    ]);
    expect(response.result()).toMatchObject({ status:200,payload:{ id:id(1),user_id:id(101),role:"catalog_reviewer" } });
    expect(JSON.stringify(response.result().payload)).not.toMatch(/assigned_by|must-not-leak|email/);
  });

  it("fails closed when either versioned database read model is unavailable",async () => {
    repository.supabaseRequest.mockRejectedValue(Object.assign(new Error("function is missing from schema cache"),{ code:"PGRST202" }));
    await expect(handlePlatformAdminRoutes(
      { method:"GET" },recorder().response,new URL("http://localhost/api/admin/overview"),
    )).rejects.toMatchObject({ statusCode:503,code:"PLATFORM_OVERVIEW_SCHEMA_UNAVAILABLE",expose:true });
    await expect(handlePlatformAdminRoutes(
      { method:"GET" },recorder().response,new URL("http://localhost/api/admin/roles?scope=all"),
    )).rejects.toMatchObject({ statusCode:503,code:"PLATFORM_ROLE_ASSIGNMENT_SCHEMA_UNAVAILABLE",expose:true });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });

  it("uses bounded takeover pages and rejects a cursor from another lifecycle scope",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([takeoverRow(1),takeoverRow(2),takeoverRow(3)])
      .mockResolvedValueOnce([takeoverRow(3)]);
    const first=recorder();
    await handlePlatformAdminRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/takeover-plans?scope=available&limit=2"));

    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/list_platform_admin_takeover_plans_v1",{
      method:"POST",body:expect.objectContaining({ p_scope:"available",p_before_at:null,p_before_id:null,p_limit:3 }),
    });
    expect(first.result()).toMatchObject({ status:200,payload:{ has_more:true } });
    expect(first.result().payload.items).toHaveLength(2);
    expect(JSON.stringify(first.result().payload)).not.toMatch(/token_hash|created_by|activated_by|revoked_by|must-not-leak|email/);

    const second=recorder();
    await handlePlatformAdminRoutes(
      { method:"GET" },second.response,
      new URL(`http://localhost/api/admin/takeover-plans?scope=available&limit=2&checked_at=${encodeURIComponent(first.result().payload.checked_at)}&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    );
    expect(repository.supabaseRequest).toHaveBeenLastCalledWith("rpc/list_platform_admin_takeover_plans_v1",{
      method:"POST",body:expect.objectContaining({
        p_scope:"available",p_checked_at:first.result().payload.checked_at,
        p_before_at:takeoverRow(2).created_at,p_before_id:id(202),p_limit:3,
      }),
    });

    await expect(handlePlatformAdminRoutes(
      { method:"GET" },recorder().response,
      new URL(`http://localhost/api/admin/takeover-plans?scope=revoked&limit=2&checked_at=${encodeURIComponent(first.result().payload.checked_at)}&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    )).rejects.toMatchObject({ statusCode:400,code:"PLATFORM_QUEUE_CURSOR_INVALID" });
    expect(repository.supabaseRequest).toHaveBeenCalledTimes(2);
  });

  it("uses controlled detail reads after arm, revoke and activation writes",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce(id(201)).mockResolvedValueOnce([takeoverRow(1)])
      .mockResolvedValueOnce(id(201)).mockResolvedValueOnce([takeoverRow(1,{ status:"revoked",revoked_at:"2026-07-31T14:30:00.000Z" })])
      .mockResolvedValueOnce(id(201)).mockResolvedValueOnce([takeoverRow(1,{ status:"activated",activated_at:"2026-07-31T14:31:00.000Z" })]);

    const arm=recorder();
    await handlePlatformAdminRoutes(request({
      action:"arm",candidate_user_id:id(301),reason:"平台主管理负责人不可用时受控接管",
      expires_at:new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      activation_token:"A".repeat(43),idempotency_key:id(901),
    }),arm.response,new URL("http://localhost/api/admin/takeover-plans"));
    expect(repository.supabaseRequest.mock.calls.slice(0,2).map(call => call[0])).toEqual([
      "rpc/create_platform_admin_takeover_plan_idempotent","rpc/get_platform_admin_takeover_plan_v1",
    ]);
    expect(arm.result().payload.activation_token).toBe("A".repeat(43));
    expect(JSON.stringify(arm.result().payload)).not.toMatch(/token_hash|created_by|activated_by|revoked_by|must-not-leak|email/);

    const revoke=recorder();
    await handlePlatformAdminRoutes(request({
      action:"revoke",plan_id:id(201),reason:"负责人恢复值守，撤销备用计划",idempotency_key:id(902),
    }),revoke.response,new URL("http://localhost/api/admin/takeover-plans"));
    expect(repository.supabaseRequest.mock.calls.slice(2,4).map(call => call[0])).toEqual([
      "rpc/revoke_platform_admin_takeover_plan_idempotent","rpc/get_platform_admin_takeover_plan_v1",
    ]);

    const activate=recorder();
    await handlePlatformAdminRoutes(request({ activation_token:"B".repeat(43),idempotency_key:id(903) }),activate.response,new URL("http://localhost/api/admin/takeover-activate"));
    expect(repository.supabaseRequest.mock.calls.slice(4,6).map(call => call[0])).toEqual([
      "rpc/activate_platform_admin_takeover_idempotent_v2","rpc/get_platform_admin_takeover_plan_v1",
    ]);
    expect(activate.result()).toMatchObject({ status:200,payload:{ activated:true,plan:{ id:id(201),status:"activated" } } });
  });

  it("returns current-candidate eligibility only and fails closed on missing takeover functions",async () => {
    repository.supabaseRequest.mockResolvedValueOnce([{
      id:id(201),status:"armed",token_last4:"A01z",reason:"备用接管资格",
      expires_at:"2099-12-31T15:59:59.000Z",created_at:"2026-07-31T12:00:00.000Z",
      candidate_user_id:"must-not-leak",token_hash:"must-not-leak",
    }]);
    const response=recorder();
    await handlePlatformAdminRoutes({ method:"GET" },response.response,new URL("http://localhost/api/admin/takeover-eligibility"));
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/list_platform_admin_takeover_eligibility_v1",{
      method:"POST",body:expect.objectContaining({ p_candidate_user_id:id(998),p_limit:3 }),
    });
    expect(JSON.stringify(response.result().payload)).not.toMatch(/candidate_user_id|token_hash|must-not-leak/);

    repository.supabaseRequest.mockRejectedValueOnce(Object.assign(new Error("function missing from schema cache"),{ code:"PGRST202" }));
    await expect(handlePlatformAdminRoutes(
      { method:"GET" },recorder().response,new URL("http://localhost/api/admin/takeover-plans?scope=all"),
    )).rejects.toMatchObject({ statusCode:503,code:"PLATFORM_TAKEOVER_SCHEMA_UNAVAILABLE",expose:true });
  });
});
