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

function recorder() {
  let status=null,payload=null;
  return {
    response:{ writeHead(nextStatus) { status=nextStatus; },end(body) { payload=JSON.parse(body); } },
    result:() => ({ status,payload }),
  };
}

function id(index) {
  return `00000000-0000-4000-8000-${String(index).padStart(12,"0")}`;
}

function queueRow(index,overrides={}) {
  const productId=id(index);
  const versionId=id(100 + index);
  const timestamp=new Date(Date.UTC(2026,6,31,13)-index * 3_600_000).toISOString();
  return {
    id:productId,
    store_id:id(300 + index),
    sku:`SKU-${index}`,
    name:`审核商品 ${index}`,
    category:"服饰",
    category_id:id(400 + index),
    brand_id:null,
    ip_license_id:null,
    resource_type:"product",
    description:"只包含审核必需的商品摘要",
    cover_url:"https://cdn.example.test/product.webp",
    base_price:399,
    currency:"CNY",
    customizable:true,
    status:"pending_review",
    policy_decision:"allow",
    created_at:timestamp,
    updated_at:timestamp,
    submitted_at:timestamp,
    reviewed_at:null,
    review_reason:null,
    governance_reason:null,
    governed_at:null,
    current_review_version_id:versionId,
    approved_review_version_id:null,
    store_summary:{ id:id(300 + index),name:"审核店铺",store_type:"merchant",status:"active",owner_id:"must-not-leak" },
    review_version:{
      id:versionId,
      product_id:productId,
      store_id:id(300 + index),
      version:2,
      base_version_id:id(200 + index),
      status:"pending",
      snapshot:{ product:{ base_price:399 },variants:[],template:null },
      submitted_at:timestamp,
      submitted_by:"must-not-leak",
    },
    base_review_version:{ id:id(200 + index),version:1,status:"approved",snapshot:{ product:{ base_price:429 },variants:[],template:null },reviewed_by:"must-not-leak" },
    active_appeal:null,
    ...overrides,
  };
}

function request(method,body) {
  const value=Readable.from([Buffer.from(JSON.stringify(body))]);
  value.method=method;
  return value;
}

describe("database product-review queue boundary",() => {
  beforeEach(() => {
    vi.clearAllMocks();
    auth.requirePlatformPermission.mockResolvedValue({ user:{ id:id(999) } });
  });

  it("pushes status, keyset cursor and limit plus one into the server-only RPC",async () => {
    repository.supabaseRequest
      .mockResolvedValueOnce([queueRow(1),queueRow(2),queueRow(3)])
      .mockResolvedValueOnce([queueRow(3)]);

    const first=recorder();
    await handleCatalogRoutes({ method:"GET" },first.response,new URL("http://localhost/api/admin/product-reviews?status=pending_review&limit=2"));

    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(1,"rpc/list_platform_product_reviews_v1",{
      method:"POST",
      body:{ p_status:"pending_review",p_product_id:null,p_before_at:null,p_before_id:null,p_limit:3 },
    });
    expect(first.result()).toMatchObject({ status:200,payload:{ has_more:true } });
    expect(first.result().payload.items.map(item => item.id)).toEqual([id(1),id(2)]);
    expect(JSON.stringify(first.result().payload)).not.toMatch(/owner_id|submitted_by|reviewed_by|must-not-leak/);

    const second=recorder();
    await handleCatalogRoutes(
      { method:"GET" },
      second.response,
      new URL(`http://localhost/api/admin/product-reviews?status=pending_review&limit=2&cursor=${encodeURIComponent(first.result().payload.next_cursor)}`),
    );
    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(2,"rpc/list_platform_product_reviews_v1",{
      method:"POST",
      body:expect.objectContaining({ p_before_at:queueRow(2).updated_at,p_before_id:id(2),p_limit:3 }),
    });
    expect(second.result().payload).toMatchObject({ has_more:false,next_cursor:null });
  });

  it("fails closed instead of falling back when the RPC schema is unavailable",async () => {
    repository.supabaseRequest.mockRejectedValue(Object.assign(new Error("function missing from schema cache"),{ code:"PGRST202" }));
    await expect(handleCatalogRoutes(
      { method:"GET" },
      recorder().response,
      new URL("http://localhost/api/admin/product-reviews?status=pending_review&limit=20"),
    )).rejects.toMatchObject({ statusCode:503,code:"PRODUCT_REVIEW_QUEUE_SCHEMA_UNAVAILABLE",expose:true });
    expect(repository.readLocalDb).not.toHaveBeenCalled();
  });

  it("rejects a stale current review version before the mutation RPC",async () => {
    repository.supabaseRequest.mockResolvedValueOnce([queueRow(8)]);
    await expect(handleCatalogRoutes(
      request("PATCH",{ decision:"reject",review_version_id:id(808),reason:"请更新商品资料" }),
      recorder().response,
      new URL(`http://localhost/api/admin/product-reviews/${id(8)}`),
    )).rejects.toMatchObject({ statusCode:409 });
    expect(repository.supabaseRequest).toHaveBeenCalledTimes(1);
  });

  it("refreshes one reviewed product through the same projection and never reads owner data",async () => {
    const pending=queueRow(9);
    const rejected=queueRow(9,{
      status:"rejected",
      reviewed_at:"2026-07-31T13:20:00.000Z",
      review_reason:"请更新商品资料",
      review_version:{ ...pending.review_version,status:"rejected",reviewed_at:"2026-07-31T13:20:00.000Z",review_reason:"请更新商品资料" },
    });
    repository.supabaseRequest
      .mockResolvedValueOnce([pending])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([rejected]);
    const response=recorder();

    await handleCatalogRoutes(
      request("PATCH",{ decision:"reject",review_version_id:pending.review_version.id,reason:"请更新商品资料" }),
      response.response,
      new URL(`http://localhost/api/admin/product-reviews/${pending.id}`),
    );

    expect(response.result()).toMatchObject({ status:200,payload:{ id:pending.id,status:"rejected" } });
    expect(repository.supabaseRequest.mock.calls.map(call => call[0])).toEqual([
      "rpc/list_platform_product_reviews_v1",
      "rpc/review_product_version_v2",
      "rpc/list_platform_product_reviews_v1",
    ]);
    expect(repository.supabaseRequest).toHaveBeenLastCalledWith("rpc/list_platform_product_reviews_v1",{
      method:"POST",
      body:{ p_status:"all",p_product_id:pending.id,p_before_at:null,p_before_id:null,p_limit:1 },
    });
    expect(JSON.stringify(response.result().payload)).not.toMatch(/owner_id|submitted_by|reviewed_by|must-not-leak/);
  });

  it("rechecks the immutable review snapshot and sends the complete policy summary to the atomic review RPC",async () => {
    const pending=queueRow(10,{ review_version:{
      ...queueRow(10).review_version,
      snapshot:{ product:{ name:"城市夹克",category:"服饰",description:"通勤设计",catalog_attributes:{ color:"灰色" },metadata:{} },variants:[],template:null },
    } });
    const assessment={ decision:"allow",rule_ids:[],matched_count:0,rule_ids_truncated:false,policy_version:"a".repeat(32) };
    repository.supabaseRequest
      .mockResolvedValueOnce([pending])
      .mockResolvedValueOnce([assessment])
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce([queueRow(10,{ status:"active" })]);

    await handleCatalogRoutes(
      request("PATCH",{ decision:"approve",review_version_id:pending.review_version.id,reason:"资料核验通过" }),
      recorder().response,
      new URL(`http://localhost/api/admin/product-reviews/${pending.id}`),
    );

    expect(repository.supabaseRequest).toHaveBeenNthCalledWith(3,"rpc/review_product_version_v2",{
      method:"POST",
      body:expect.objectContaining({
        p_product_id:pending.id,
        p_review_version_id:pending.review_version.id,
        p_normalized_policy_text:"城市夹克 服饰 通勤设计 灰色",
        p_policy_decision:"allow",
        p_policy_rule_ids:[],
        p_policy_matched_count:0,
        p_policy_rule_ids_truncated:false,
        p_policy_version:"a".repeat(32),
      }),
    });
  });
});
