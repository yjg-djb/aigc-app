import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(() => vi.fn());
vi.mock("../../src/app/services/api/client",() => ({ apiRequest }));

import { listProductReviews } from "../../src/app/services/api/catalog";
import { listContentSafetyCaseEvents, listContentSafetyCases } from "../../src/app/services/api/contentSafety";

describe("platform queue pagination API",() => {
  beforeEach(() => apiRequest.mockReset().mockResolvedValue({ items:[],has_more:false,next_cursor:null }));

  it("forwards bounded product review pages and opaque cursors",async () => {
    await listProductReviews("pending_review",{ cursor:"opaque+/cursor=",limit:35 });
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/admin/product-reviews?status=pending_review&limit=35&cursor=opaque%2B%2Fcursor%3D",
    );
  });

  it("binds content queue, resource type, page size, and cursor in the request",async () => {
    await listContentSafetyCases("appealed","creation",{ cursor:"content-cursor",limit:20 });
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/admin/content-cases?queue=appealed&type=creation&limit=20&cursor=content-cursor",
    );
  });

  it("binds a governance history cursor to the encoded case resource",async () => {
    await listContentSafetyCaseEvents("comment","comment/id",{ cursor:"event+/cursor=",limit:25 });
    expect(apiRequest).toHaveBeenCalledWith(
      "/api/admin/content-cases/comment/comment%2Fid/events?limit=25&cursor=event%2B%2Fcursor%3D",
    );
  });
});
