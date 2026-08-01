import { Readable } from "node:stream";
import { beforeEach,describe,expect,it,vi } from "vitest";

const auth=vi.hoisted(() => ({ requirePlatformPermission:vi.fn() }));
const repository=vi.hoisted(() => ({ readLocalDb:vi.fn(),writeLocalDb:vi.fn(),supabaseRequest:vi.fn() }));

vi.mock("../../server/auth.mjs",() => ({
  requestUserId:vi.fn(),
  requirePlatformPermission:auth.requirePlatformPermission,
}));
vi.mock("../../server/config.mjs",async importOriginal => ({
  ...(await importOriginal()),
  configured:{ database:true },
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handleContentSafetyRoutes } from "../../server/routes/content-safety.mjs";

function recorder() {
  let status=null,payload=null;
  return {
    response:{ writeHead(nextStatus) { status=nextStatus; },end(body) { payload=JSON.parse(body); } },
    result:() => ({ status,payload }),
  };
}

function resourceId(index) {
  return `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`;
}

function queueRow(index,{ active=true }={}) {
  const id=resourceId(index);
  const createdAt=new Date(Date.UTC(2026,6,31,12)-index * 3_600_000).toISOString();
  return {
    case_id:`creation:${id}`,
    resource_type:"creation",
    resource_id:id,
    owner_id:resourceId(100 + index),
    title:`案件 ${index}`,
    body:"仅包含公开审核摘要",
    image_url:"storage://ai-assets/private/cover.png",
    publication_status:"published",
    moderation_status:active ? "active" : "hidden",
    moderation_reason:active ? null : "审核结论",
    created_at:createdAt,
    active_report:active ? {
      id:resourceId(200 + index),
      resource_type:"creation",
      resource_id:id,
      category:"infringement",
      details:"待核验授权证明",
      status:"pending",
      created_at:createdAt,
      updated_at:createdAt,
      reporter_id:"must-not-leak",
      source_event_key:"must-not-leak",
    } : null,
    active_appeal:null,
    active_publication_appeal:null,
    payload:{ prompt:"must-not-leak" },
  };
}

describe("database content-safety queue boundary",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requirePlatformPermission.mockResolvedValue({ user:{ id:resourceId(999) } });
  });

  it("pushes filters, stable cursor and limit plus one into the server-only RPC",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([queueRow(1),queueRow(2),queueRow(3)])
      .mockResolvedValueOnce([queueRow(3)]);

    const first=recorder();
    await handleContentSafetyRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/content-cases?queue=reported&type=creation&limit=2"));

    expect(auth.requirePlatformPermission).toHaveBeenCalledWith(expect.anything(),"platform.content.read");
    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(1,"rpc/list_content_safety_cases_v1",{
      method:"POST",
      body:{
        p_queue:"reported",
        p_resource_type:"creation",
        p_resource_id:null,
        p_before_at:null,
        p_before_id:null,
        p_limit:3,
      },
    });
    expect(first.result().payload).toMatchObject({ has_more:true });
    expect(first.result().status).toBe(200);
    expect(first.result().payload.items.map(item => item.resource_id)).toEqual([resourceId(1),resourceId(2)]);
    expect(first.result().payload.items[0].image_url).toBeNull();
    expect(JSON.stringify(first.result().payload)).not.toMatch(/must-not-leak|reporter_id|source_event_key|payload/);

    const second=recorder();
    await handleContentSafetyRoutes(
      { method:"GET" },
      second.response,
      new URL(`http://localhost/api/admin/content-cases?queue=reported&type=creation&limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    );
    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(2,"rpc/list_content_safety_cases_v1",{
      method:"POST",
      body:expect.objectContaining({
        p_before_at:queueRow(2).created_at,
        p_before_id:`creation:${resourceId(2)}`,
        p_limit:3,
      }),
    });
    expect(second.result().payload).toMatchObject({ has_more:false,next_cursor:null });
  });

  it("fails closed with a stable public error while the RPC schema is unavailable",async () => {
    repository.supabaseRequest.mockRejectedValue(Object.assign(new Error("function missing from schema cache"),{ code:"PGRST202" }));
    await expect(handleContentSafetyRoutes(
      { method:"GET" },
      recorder().response,
      new URL("http://localhost/api/admin/content-cases?queue=reported&type=all&limit=20"),
    )).rejects.toMatchObject({ statusCode:503,code:"CONTENT_SAFETY_QUEUE_SCHEMA_UNAVAILABLE",expose:true });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });

  it("refreshes one moderated resource through the same bounded read model",async () => {
    const id=resourceId(8);
    repository.supabaseRequest.mockImplementation(async (target) => {
      if (target === "rpc/transition_content_moderation_idempotent") return [];
      if (target === "rpc/list_content_safety_cases_v1") return [queueRow(8,{ active:false })];
      throw new Error(`unexpected broad database read: ${target}`);
    });
    const request=Readable.from([Buffer.from(JSON.stringify({
      action:"hide",
      reason:"已核验授权材料不足",
      report_id:resourceId(208),
      appeal_id:null,
      idempotency_key:"moderate-queue-8",
    }))]);
    request.method="PATCH";
    const response=recorder();

    await handleContentSafetyRoutes(request,response.response,new URL(`http://localhost/api/admin/content-cases/creation/${id}`));

    expect(response.result()).toMatchObject({ status:200,payload:{ id:`creation:${id}`,resource_id:id,moderation_status:"hidden" } });
    expect(repository.supabaseRequest).toHaveBeenLastCalledWith("rpc/list_content_safety_cases_v1",{
      method:"POST",
      body:{
        p_queue:"all",
        p_resource_type:"creation",
        p_resource_id:id,
        p_before_at:null,
        p_before_id:null,
        p_limit:1,
      },
    });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });
});
