import { beforeEach,describe,expect,it,vi } from "vitest";

const apiRequest=vi.hoisted(()=>vi.fn());
vi.mock("../../src/app/services/api/client",()=>({ apiRequest }));

import {
  clearSearchHistory,
  listSearchHistory,
  recordSearchHistory,
  searchDiscovery,
} from "../../src/app/services/api/search";

describe("discovery search API",()=>{
  beforeEach(()=>apiRequest.mockReset().mockResolvedValue({}));

  it("encodes query, filters and opaque cursors",async()=>{
    await searchDiscovery({ query:"城市 夹克",type:"product",cursor:"opaque+/cursor=",limit:12 });
    expect(apiRequest).toHaveBeenCalledWith("/api/search?q=%E5%9F%8E%E5%B8%82+%E5%A4%B9%E5%85%8B&type=product&limit=12&cursor=opaque%2B%2Fcursor%3D");
  });

  it("uses explicit account-history methods and normalized metrics",async()=>{
    await listSearchHistory();
    await recordSearchHistory({ query:"滑雪",type:"all",resultCount:3,latencyMs:12.7,outcome:"results" });
    await clearSearchHistory();
    expect(apiRequest.mock.calls).toEqual([
      ["/api/search/history"],
      ["/api/search/history",expect.objectContaining({ method:"POST",body:expect.stringContaining('"latency_ms":13') })],
      ["/api/search/history",{ method:"DELETE" }],
    ]);
  });
});
