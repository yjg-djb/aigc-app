import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const auth=vi.hoisted(() => ({ requirePlatformPermission:vi.fn(),requireStoreManager:vi.fn() }));
const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),writeLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/auth.mjs",() => auth);
vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),configured:{ database:true },
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handlePolicyGovernanceRoutes } from "../../server/routes/policy-governance.mjs";

function id(index) { return `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`; }
function brandRow(index=1,overrides={}) {
  return {
    id:id(index),name:`品牌 ${index}`,normalized_name:"must-not-leak",aliases:[],logo_url:null,
    owner_entity_name:"品牌权利主体",owner_store_id:id(101),status:"active",verification_note:null,
    created_at:"2026-01-01T00:00:00.000Z",updated_at:new Date(Date.UTC(2026,6,31,8)-index * 60_000).toISOString(),
    created_by:"must-not-leak",reviewed_by:"must-not-leak",...overrides,
  };
}
function licenseRow(index=1,overrides={}) {
  return {
    id:id(index),brand_id:id(501),ip_name:`授权 ${index}`,licensor_name:"品牌权利主体",licensee_store_id:id(101),
    territories:["中国大陆"],channels:["IDO APP"],category_ids:[],starts_at:"2026-01-01T00:00:00.000Z",
    expires_at:new Date(Date.UTC(2026,7,1)+index * 86400000).toISOString(),status:"active",
    evidence_attached:true,evidence_object_path:"ip-license-evidence/private/secret.pdf",license_reference:`LIC-${index}`,
    review_note:null,created_at:"2026-01-01T00:00:00.000Z",updated_at:"2026-07-31T08:00:00.000Z",
    created_by:"must-not-leak",reviewed_by:"must-not-leak",...overrides,
  };
}
function recorder() {
  let status=null,payload=null;
  return { response:{ writeHead(next) { status=next; },end(body) { payload=JSON.parse(body); } },result:() => ({status,payload}) };
}
function request(method,body) {
  const value=Readable.from([Buffer.from(JSON.stringify(body))]);
  value.method=method;
  return value;
}

describe("database policy governance read boundaries",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requirePlatformPermission.mockResolvedValue({ user:{ id:id(999) },access:{} });
    auth.requireStoreManager.mockResolvedValue({ store:{ id:id(101) },user:{ id:id(998) } });
  });

  it("loads exact summary counts through one aggregate RPC",async () => {
    repository.supabaseRequest.mockResolvedValueOnce([{
      checked_at:"2026-07-31T08:00:00.000Z",active_brands:"31",pending_brands:"7",
      active_licenses:"19",expiring_licenses:"3",active_rules:"42",
    }]);
    const response=recorder();
    await handlePolicyGovernanceRoutes({method:"GET"},response.response,new URL("http://localhost/api/admin/policy-governance?checked_at=2026-07-31T08%3A00%3A00.000Z"));
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/get_policy_governance_summary_v1",{
      method:"POST",body:{p_checked_at:"2026-07-31T08:00:00.000Z"},
    });
    expect(response.result()).toMatchObject({status:200,payload:{summary:{activeBrands:31,pendingBrands:7,activeLicenses:19,expiringLicenses:3,activeRules:42}}});
  });

  it("uses a checked-time-bound ascending license cursor and rejects cross-scope reuse",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([licenseRow(1),licenseRow(2),licenseRow(3)])
      .mockResolvedValueOnce([licenseRow(3)]);
    const first=recorder();
    await handlePolicyGovernanceRoutes({method:"GET"},first.response,new URL("http://localhost/api/admin/policy-governance/licenses?scope=expiring&limit=2&checked_at=2026-07-31T08%3A00%3A00.000Z"));
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/list_ip_license_grants_v1",{
      method:"POST",body:{p_scope:"expiring",p_checked_at:"2026-07-31T08:00:00.000Z",p_after_at:null,p_after_id:null,p_limit:3},
    });
    expect(first.result()).toMatchObject({status:200,payload:{has_more:true,checked_at:"2026-07-31T08:00:00.000Z"}});
    expect(first.result().payload.items).toHaveLength(2);
    expect(JSON.stringify(first.result().payload)).not.toMatch(/evidence_object_path|secret\.pdf|created_by|reviewed_by|must-not-leak/);

    const second=recorder();
    await handlePolicyGovernanceRoutes(
      {method:"GET"},second.response,
      new URL(`http://localhost/api/admin/policy-governance/licenses?scope=expiring&limit=2&checked_at=${encodeURIComponent(first.result().payload.checked_at)}&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    );
    expect(repository.supabaseRequest).toHaveBeenLastCalledWith("rpc/list_ip_license_grants_v1",{
      method:"POST",body:{
        p_scope:"expiring",p_checked_at:first.result().payload.checked_at,p_after_at:licenseRow(2).expires_at,
        p_after_id:id(2),p_limit:3,
      },
    });

    await expect(handlePolicyGovernanceRoutes(
      {method:"GET"},recorder().response,
      new URL(`http://localhost/api/admin/policy-governance/licenses?scope=expired&limit=2&checked_at=${encodeURIComponent(first.result().payload.checked_at)}&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    )).rejects.toMatchObject({statusCode:400,code:"PLATFORM_QUEUE_CURSOR_INVALID"});
    expect(repository.supabaseRequest).toHaveBeenCalledTimes(2);
  });

  it("uses controlled single-resource reads after create and status writes",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce(id(1)).mockResolvedValueOnce([licenseRow(1)])
      .mockResolvedValueOnce(id(1)).mockResolvedValueOnce([licenseRow(1,{status:"revoked"})]);
    const created=recorder();
    await handlePolicyGovernanceRoutes(request("POST",{
      resource_id:id(1),idempotency_key:id(901),ip_name:"城市机能联名",brand_id:id(501),
      licensor_name:"品牌权利主体",licensee_store_id:id(101),license_reference:"LIC-1",
      territories:["中国大陆"],channels:["IDO APP"],starts_at:"2026-01-01T00:00:00.000Z",
      expires_at:"2027-01-01T00:00:00.000Z",evidence_object_path:`ip-license-evidence/${id(1)}/evidence.pdf`,reason:"授权材料核验完成",
    }),created.response,new URL("http://localhost/api/admin/policy-governance/licenses"));
    expect(repository.supabaseRequest.mock.calls.slice(0,2).map(call => call[0])).toEqual([
      "rpc/create_policy_resource_idempotent","rpc/get_ip_license_grant_v1",
    ]);
    expect(JSON.stringify(created.result().payload)).not.toMatch(/evidence_object_path|secret\.pdf|created_by|reviewed_by|must-not-leak/);

    const transitioned=recorder();
    await handlePolicyGovernanceRoutes(request("PATCH",{
      status:"revoked",reason:"授权方书面通知撤销",idempotency_key:id(902),
    }),transitioned.response,new URL(`http://localhost/api/admin/policy-governance/licenses/${id(1)}/status`));
    expect(repository.supabaseRequest.mock.calls.slice(2,4).map(call => call[0])).toEqual([
      "rpc/transition_policy_resource_idempotent","rpc/get_ip_license_grant_v1",
    ]);
    expect(transitioned.result()).toMatchObject({status:200,payload:{id:id(1),status:"revoked",evidence_attached:true}});
  });

  it("loads merchant options through one store-scoped RPC without returning private paths",async () => {
    repository.supabaseRequest.mockResolvedValueOnce({
      brands:[brandRow(501,{owner_store_id:id(777)})],licenses:[licenseRow(1)],
    });
    const response=recorder();
    await handlePolicyGovernanceRoutes({method:"GET"},response.response,new URL("http://localhost/api/merchant/policy-options"));
    expect(repository.supabaseRequest).toHaveBeenCalledWith("rpc/get_merchant_policy_options_v1",{
      method:"POST",body:expect.objectContaining({p_store_id:id(101)}),
    });
    expect(response.result().payload.brands).toHaveLength(1);
    expect(JSON.stringify(response.result().payload)).not.toMatch(/evidence_object_path|secret\.pdf|normalized_name|created_by|reviewed_by|must-not-leak/);
  });

  it("fails closed when a versioned database read function is unavailable",async () => {
    repository.supabaseRequest.mockRejectedValue(Object.assign(new Error("function missing from schema cache"),{code:"PGRST202"}));
    await expect(handlePolicyGovernanceRoutes(
      {method:"GET"},recorder().response,new URL("http://localhost/api/admin/policy-governance/brands?scope=all"),
    )).rejects.toMatchObject({statusCode:503,code:"POLICY_GOVERNANCE_SCHEMA_UNAVAILABLE",expose:true});
    await expect(handlePolicyGovernanceRoutes(
      {method:"GET"},recorder().response,new URL("http://localhost/api/merchant/policy-options"),
    )).rejects.toMatchObject({statusCode:503,code:"POLICY_GOVERNANCE_SCHEMA_UNAVAILABLE",expose:true});
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });
});
