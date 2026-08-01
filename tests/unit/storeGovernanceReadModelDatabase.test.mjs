import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const auth=vi.hoisted(() => ({ requirePlatformPermission:vi.fn() }));
const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),writeLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/auth.mjs",() => ({
  findManagedStore:vi.fn(),
  requestUser:vi.fn(),
  requestUserId:vi.fn(),
  requirePlatformPermission:auth.requirePlatformPermission,
  requireStoreManager:vi.fn(),
}));
vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),
  configured:{ database:true },
  PRESENTATION_DEMO_ENABLED:false,
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handleCatalogRoutes } from "../../server/routes/catalog.mjs";

function id(index) {
  return `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`;
}

function queueRow(index,overrides={}) {
  const timestamp=new Date(Date.UTC(2026,6,31,13)-index * 3_600_000).toISOString();
  return {
    id:id(index),name:`治理店铺 ${index}`,slug:`governance-store-${index}`,store_type:"merchant",logo_url:null,
    description:"最小化店铺摘要",status:"pending",submitted_at:timestamp,qualification_expires_at:"2027-07-31T13:00:00.000Z",
    qualification_state:"current",updated_at:timestamp,owner_id:"must-not-leak",application:{ contact_phone:"must-not-leak" },
    ...overrides,
  };
}

function detailRow(index,overrides={}) {
  return {
    ...queueRow(index),
    application_summary:{ entity_type:"company",entity_name:"治理测试有限公司",contact_name:"林岚",contact_phone:"13800009999",product_categories:["服饰"],agreement_version:"must-not-leak" },
    rejection_reason:null,reviewed_at:null,qualification_type:"营业执照",qualification_number:"91310000DETAIL26",qualification_verified_at:"2026-07-31T10:00:00.000Z",
    suspension_reason:null,suspended_at:null,restored_at:null,created_at:"2026-07-01T10:00:00.000Z",reviewed_by:"must-not-leak",qualification_updated_by:"must-not-leak",
    ...overrides,
  };
}

function historyRow(index) {
  return {
    id:id(100 + index),store_id:id(1),action:"qualification_update",from_status:"pending",to_status:"pending",reason:`资质复核记录 ${index}`,
    created_at:new Date(Date.UTC(2026,6,31,12)-index * 60_000).toISOString(),actor_id:"must-not-leak",source_event_key:"must-not-leak",metadata:{ secret:"must-not-leak" },
  };
}

function recorder() {
  let status=null,payload=null;
  return {
    response:{ writeHead(nextStatus) { status=nextStatus; },end(body) { payload=JSON.parse(body); } },
    result:() => ({ status,payload }),
  };
}

function request(method,body) {
  const value=Readable.from([Buffer.from(JSON.stringify(body))]);
  value.method=method;
  return value;
}

describe("database store-governance read boundaries",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requirePlatformPermission.mockResolvedValue({ user:{ id:id(999) } });
  });

  it("pushes queue filters and a stable cursor into the versioned RPC without exposing application data",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([queueRow(1),queueRow(2),queueRow(3)])
      .mockResolvedValueOnce([queueRow(3)]);

    const first=recorder();
    await handleCatalogRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/store-applications?status=pending&limit=2"));

    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(1,"rpc/list_platform_store_governance_v1",{
      method:"POST",
      body:{ p_status:"pending",p_qualification:null,p_before_at:null,p_before_id:null,p_limit:3 },
    });
    expect(first.result()).toMatchObject({ status:200,payload:{ has_more:true } });
    expect(JSON.stringify(first.result().payload)).not.toMatch(/owner_id|application|contact_phone|must-not-leak/);

    const second=recorder();
    await handleCatalogRoutes(
      { method:"GET" },
      second.response,
      new URL(`http://localhost/api/admin/store-applications?status=pending&limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    );
    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(2,"rpc/list_platform_store_governance_v1",{
      method:"POST",
      body:expect.objectContaining({ p_before_at:queueRow(2).updated_at,p_before_id:id(2),p_limit:3 }),
    });
  });

  it("rejects a cursor from another merchant queue before querying the database",async () => {
    repository.supabaseRequest.mockResolvedValueOnce([queueRow(1),queueRow(2)]);
    const first=recorder();
    await handleCatalogRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/store-applications?status=pending&limit=1"));

    await expect(handleCatalogRoutes(
      { method:"GET" },
      recorder().response,
      new URL(`http://localhost/api/admin/store-applications?status=active&limit=1&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    )).rejects.toMatchObject({ statusCode:400,code:"PLATFORM_QUEUE_CURSOR_INVALID" });
    expect(repository.supabaseRequest).toHaveBeenCalledTimes(1);
  });

  it("loads whitelisted single-store detail and paginated history without actor or source metadata",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([detailRow(1)])
      .mockResolvedValueOnce([historyRow(1),historyRow(2),historyRow(3)]);

    const detail=recorder();
    await handleCatalogRoutes({ method:"GET" },detail.response,new URL(`http://localhost/api/admin/store-applications/${id(1)}`));
    expect(detail.result()).toMatchObject({ status:200,payload:{ application:{ entity_name:"治理测试有限公司",contact_phone:"13800009999" } } });
    expect(JSON.stringify(detail.result().payload)).not.toMatch(/owner_id|reviewed_by|qualification_updated_by|agreement_version|must-not-leak/);

    const history=recorder();
    await handleCatalogRoutes({ method:"GET" },history.response,new URL(`http://localhost/api/admin/store-applications/${id(1)}/history?limit=2`));
    expect(history.result()).toMatchObject({ status:200,payload:{ has_more:true } });
    expect(history.result().payload.items).toHaveLength(2);
    expect(JSON.stringify(history.result().payload)).not.toMatch(/actor_id|source_event_key|metadata|must-not-leak/);
  });

  it("fails closed when the new database read model is missing",async () => {
    repository.supabaseRequest.mockRejectedValue(Object.assign(new Error("function is missing from schema cache"),{ code:"PGRST202" }));
    await expect(handleCatalogRoutes(
      { method:"GET" },
      recorder().response,
      new URL("http://localhost/api/admin/store-applications?status=pending&limit=20"),
    )).rejects.toMatchObject({ statusCode:503,code:"STORE_GOVERNANCE_SCHEMA_UNAVAILABLE",expose:true });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });

  it("uses the same controlled detail projection before and after a governance transition",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([detailRow(1)])
      .mockResolvedValueOnce(id(1))
      .mockResolvedValueOnce([detailRow(1,{ status:"active",reviewed_at:"2026-07-31T14:00:00.000Z",updated_at:"2026-07-31T14:00:00.000Z" })]);
    const response=recorder();

    await handleCatalogRoutes(
      request("PATCH",{ decision:"approve",reason:"",idempotency_key:"store-action-key" }),
      response.response,
      new URL(`http://localhost/api/admin/store-applications/${id(1)}`),
    );

    expect(response.result()).toMatchObject({ status:200,payload:{ id:id(1),status:"active" } });
    expect(repository.supabaseRequest.mock.calls.map(call => call[0])).toEqual([
      "rpc/get_platform_store_governance_detail_v1",
      "rpc/transition_store_governance_idempotent",
      "rpc/get_platform_store_governance_detail_v1",
    ]);
    expect(JSON.stringify(response.result().payload)).not.toMatch(/owner_id|reviewed_by|must-not-leak/);
  });
});
