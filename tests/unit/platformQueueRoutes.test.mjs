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
  configured:{ database:false },
  PRESENTATION_DEMO_ENABLED:false,
}));
vi.mock("../../server/repositories/data.mjs",() => repository);

import { handleCatalogRoutes } from "../../server/routes/catalog.mjs";
import { handleContentSafetyRoutes } from "../../server/routes/content-safety.mjs";

function recorder() {
  let status=null,payload=null;
  return {
    response:{ writeHead(nextStatus) { status=nextStatus; },end(body) { payload=JSON.parse(body); } },
    result:() => ({ status,payload }),
  };
}

function product(id,updatedAt) {
  return { id,store_id:"store-queue",name:id,category:"服装",resource_type:"product",base_price:399,status:"pending_review",updated_at:updatedAt,created_at:updatedAt };
}

function contentDb() {
  const creations=[1,2,3].map(index => ({
    id:`creation-${index}`,
    user_id:"creator-queue",
    title:`案件 ${index}`,
    public_title:`案件 ${index}`,
    public_body:"公开审核说明",
    publication_status:"published",
    moderation_status:"active",
    payload:{},
    created_at:`2026-07-31T0${4 - index}:00:00.000Z`,
  }));
  const contentReports=creations.map((item,index) => ({
    id:`report-${index + 1}`,
    resource_type:"creation",
    resource_id:item.id,
    category:"infringement",
    details:"测试举报",
    status:"pending",
    created_at:item.created_at,
    updated_at:item.created_at,
  }));
  const contentModerationEvents=[
    { id:"event-c",resource_type:"creation",resource_id:"creation-1",actor_id:"admin-private",actor_role:"platform",action:"hide",from_status:"reviewing",to_status:"hidden",reason:"第三条记录",report_id:"report-private",appeal_id:"appeal-private",created_at:"2026-07-31T03:30:00.000Z",source_event_key:"private-c" },
    { id:"event-b",resource_type:"creation",resource_id:"creation-1",actor_role:"platform",action:"start_review",from_status:"active",to_status:"reviewing",reason:"第二条记录",created_at:"2026-07-31T02:30:00.000Z",source_event_key:"private-b" },
    { id:"event-a",resource_type:"creation",resource_id:"creation-1",actor_role:"consumer",action:"report_submit",from_status:"active",to_status:"active",reason:"第一条记录",created_at:"2026-07-31T01:30:00.000Z",source_event_key:"private-a" },
    { id:"event-foreign",resource_type:"creation",resource_id:"creation-2",actor_role:"platform",action:"dismiss",from_status:"reviewing",to_status:"active",reason:"其他案件",created_at:"2026-07-31T04:30:00.000Z" },
  ];
  return { creations,contentComments:[],contentReports,contentModerationAppeals:[],contentModerationEvents,contentPublicationAppeals:[] };
}

describe("platform queue routes",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requirePlatformPermission.mockResolvedValue({ user:{ id:"platform-reader" } });
    repository.readLocalDb.mockResolvedValue({
      stores:[{ id:"store-queue",name:"队列店铺",status:"active" }],
      products:[
        product("product-c","2026-07-31T03:00:00.000Z"),
        product("product-b","2026-07-31T02:00:00.000Z"),
        product("product-a","2026-07-31T01:00:00.000Z"),
      ],
      productReviewVersions:[],
      productGovernanceAppeals:[],
      ...contentDb(),
    });
  });

  it("returns stable product review pages after the read permission gate",async () => {
    const first=recorder();
    await handleCatalogRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/product-reviews?status=pending_review&limit=2"));
    expect(auth.requirePlatformPermission).toHaveBeenCalledWith(expect.anything(),"platform.catalog.read");
    expect(first.result().payload.items.map(item => item.id)).toEqual(["product-c","product-b"]);
    expect(first.result().payload).toMatchObject({ has_more:true });
    expect(first.result().payload.next_cursor).toEqual(expect.any(String));

    const second=recorder();
    await handleCatalogRoutes({ method:"GET" },second.response,new URL(`http://localhost/api/admin/product-reviews?status=pending_review&limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`));
    expect(second.result().payload.items.map(item => item.id)).toEqual(["product-a"]);
    expect(second.result().payload).toMatchObject({ has_more:false,next_cursor:null });
  });

  it("does not allow product cursors to cross status filters",async () => {
    const first=recorder();
    await handleCatalogRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/product-reviews?status=pending_review&limit=1"));
    await expect(handleCatalogRoutes(
      { method:"GET" },
      recorder().response,
      new URL(`http://localhost/api/admin/product-reviews?status=active&limit=1&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    )).rejects.toMatchObject({ statusCode:400,code:"PLATFORM_QUEUE_CURSOR_INVALID" });
  });

  it("returns stable content case pages after the content read permission gate",async () => {
    const first=recorder();
    await handleContentSafetyRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/content-cases?queue=reported&type=all&limit=2"));
    expect(auth.requirePlatformPermission).toHaveBeenCalledWith(expect.anything(),"platform.content.read");
    expect(first.result().payload.items.map(item => item.resource_id)).toEqual(["creation-1","creation-2"]);
    expect(first.result().payload).toMatchObject({ has_more:true });
    expect(first.result().payload.items.every(item => item.events.length === 0)).toBe(true);

    const second=recorder();
    await handleContentSafetyRoutes({ method:"GET" },second.response,new URL(`http://localhost/api/admin/content-cases?queue=reported&type=all&limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`));
    expect(second.result().payload.items.map(item => item.resource_id)).toEqual(["creation-3"]);
    expect(second.result().payload).toMatchObject({ has_more:false,next_cursor:null });
  });

  it("returns only the requested case history with a resource-bound cursor",async () => {
    const first=recorder();
    await handleContentSafetyRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/content-cases/creation/creation-1/events?limit=2"));
    expect(auth.requirePlatformPermission).toHaveBeenCalledWith(expect.anything(),"platform.content.read");
    expect(first.result().payload.items.map(item => item.id)).toEqual(["event-c","event-b"]);
    expect(first.result().payload.items[0]).not.toHaveProperty("source_event_key");
    expect(first.result().payload.items[0]).not.toHaveProperty("actor_id");
    expect(first.result().payload.items[0]).not.toHaveProperty("report_id");
    expect(first.result().payload.items[0]).not.toHaveProperty("appeal_id");
    expect(first.result().payload).toMatchObject({ has_more:true });

    const second=recorder();
    await handleContentSafetyRoutes({ method:"GET" },second.response,new URL(`http://localhost/api/admin/content-cases/creation/creation-1/events?limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`));
    expect(second.result().payload.items.map(item => item.id)).toEqual(["event-a"]);
    expect(second.result().payload).toMatchObject({ has_more:false,next_cursor:null });

    await expect(handleContentSafetyRoutes(
      { method:"GET" },
      recorder().response,
      new URL(`http://localhost/api/admin/content-cases/creation/creation-2/events?limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    )).rejects.toMatchObject({ statusCode:400,code:"PLATFORM_QUEUE_CURSOR_INVALID" });
  });

  it("checks read permission before history validation or storage access",async () => {
    repository.readLocalDb.mockClear();
    auth.requirePlatformPermission.mockRejectedValueOnce(Object.assign(new Error("forbidden"),{ statusCode:403 }));
    await expect(handleContentSafetyRoutes(
      { method:"GET" },
      recorder().response,
      new URL("http://localhost/api/admin/content-cases/creation/%2Fprivate/events?limit=2"),
    )).rejects.toMatchObject({ statusCode:403 });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });

  it("returns not found without leaking events for an unknown case",async () => {
    await expect(handleContentSafetyRoutes(
      { method:"GET" },
      recorder().response,
      new URL("http://localhost/api/admin/content-cases/creation/creation-missing/events?limit=2"),
    )).rejects.toMatchObject({ statusCode:404,code:"CONTENT_CASE_NOT_FOUND" });
  });
});
