import { describe,expect,it,vi } from "vitest";

import {
  decodeMarketCursor,
  decodeProductCursor,
  decodeReviewCursor,
  decodeSearchCursor,
  encodeMarketCursor,
  encodeProductCursor,
  encodeReviewCursor,
  encodeSearchCursor,
  normalizeSearchQuery,
  normalizeProductLimit,
} from "../../server/context/public-catalog.ts";
import { createPublicCatalogService } from "../../server/orchestration/public-catalog-service.ts";
import { createPublicCatalogRoutes } from "../../server/api/routes/public-catalog-routes.ts";
import { createMemoryCatalogReadRepository } from "../../server/storage/memory/catalog-read-repository.ts";

const productId = "40000000-0000-4000-8000-000000000001";
const reviewId = "60000000-0000-4000-8000-000000000001";
const marketItemId = "80000000-0000-4000-8000-000000000001";

describe("public catalog context", () => {
  it("round-trips stable product, review, search, and market cursors", () => {
    const productTimestamp = "2026-08-01 00:00:00.000123+00";
    expect(decodeProductCursor(encodeProductCursor(productTimestamp,productId))).toEqual({
      at:productTimestamp,id:productId,
    });
    const review = {
      id:reviewId,product_id:productId,reviewer_name:"测试用户",rating:5,body:"很好",
      published_at:"2026-08-01T00:00:00.000Z",
    };
    expect(decodeReviewCursor(encodeReviewCursor(review))).toEqual({
      at:review.published_at,id:reviewId,
    });
    const search = {
      resource_type:"product" as const,resource_id:productId,title:"星环戒指",subtitle:"星环商店",
      image_ref:null,badge:"戒指",score:12,sort_at:"2026-08-01T00:00:00.000Z",metadata:{},
    };
    const searchCursor = encodeSearchCursor(search,"星环","all");
    expect(decodeSearchCursor(searchCursor,"星环","all")).toEqual({
      scope:expect.any(String),score:12,at:search.sort_at,type:"product",id:productId,
    });
    expect(() => decodeSearchCursor(searchCursor,"雪服","all")).toThrow("搜索分页游标无效");
    expect(() => decodeSearchCursor(searchCursor,"星环","product")).toThrow("搜索分页游标无效");
    const market = {
      id:marketItemId,item_key:"star-store",item_type:"store" as const,sort_order:10,
      store_id:null,title:"星环商店",subtitle:"",asset_url:null,payload:{},is_enabled:true,store:null,
    };
    expect(decodeMarketCursor(encodeMarketCursor(market))).toEqual({ sortOrder:10,id:marketItemId });
  });

  it("normalizes search text and rejects control characters", () => {
    expect(normalizeSearchQuery("  星环   戒指 ")).toBe("星环 戒指");
    expect(() => normalizeSearchQuery("星环\u0000戒指")).toThrow("搜索关键词");
  });

  it("enforces strict public product page sizes and opaque cursor versions", () => {
    expect(normalizeProductLimit(null)).toBe(20);
    expect(normalizeProductLimit("50")).toBe(50);
    for (const value of ["0","51","1.5","invalid"]) {
      expect(() => normalizeProductLimit(value)).toThrow("商品分页数量");
    }
    const invalidVersion = Buffer.from(JSON.stringify({ v:2,at:"2026-08-01T00:00:00Z",id:productId }),"utf8").toString("base64url");
    expect(() => decodeProductCursor(invalidVersion)).toThrow("商品分页游标无效");
  });
});

describe("public catalog service with memory repository", () => {
  it("returns stable discovery pagination without a database", async () => {
    const candidates = [
      {
        resource_type:"product" as const,resource_id:productId,title:"星环戒指",subtitle:"星环商店",
        image_ref:"/product-assets/ring.webp",badge:"戒指",score:12,
        sort_at:"2026-08-01T00:00:00.000Z",
        metadata:{ category:"戒指",base_price:199,currency:"CNY",customizable:true },
      },
      {
        resource_type:"store" as const,resource_id:"20000000-0000-4000-8000-000000000001",
        title:"星环商店",subtitle:"设计戒指",image_ref:null,badge:"品牌店铺",score:7,
        sort_at:"2026-07-31T00:00:00.000Z",metadata:{},
      },
    ];
    const service = createPublicCatalogService(createMemoryCatalogReadRepository({ searchCandidates:candidates }));
    const first = await service.search({ query:"星环",type:"all",cursor:null,limit:"1",authenticated:false });
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ type:"product",title:"星环戒指" });
    expect(first.next_cursor).toBeTruthy();
    const second = await service.search({ query:"星环",type:"all",cursor:first.next_cursor,limit:"1",authenticated:false });
    expect(second.items[0]).toMatchObject({ type:"store",title:"星环商店" });
  });

  it("uses the explicit release fallback when no market version is published", async () => {
    const service = createPublicCatalogService(createMemoryCatalogReadRepository({}));
    await expect(service.marketExperience(null,"40")).resolves.toMatchObject({
      fallback:true,items:[],version:{ source:"release_fallback",label:"IDO 市场基线" },
    });
  });
});

describe("public catalog routes", () => {
  it("forwards the opaque product cursor and strict page size", async () => {
    const listProducts = vi.fn(async () => ({ items:[],next_cursor:null }));
    const sent: unknown[] = [];
    const route = createPublicCatalogRoutes({ listProducts } as never,(_response,status,payload) => sent.push({ status,payload }));
    const handled = await route({
      req:{ method:"GET",headers:{} } as never,
      res:{} as never,
      url:new URL("http://test/api/products?cursor=opaque%2B%2Fcursor%3D&limit=25"),
    });
    expect(handled).toBe(true);
    expect(listProducts).toHaveBeenCalledWith("opaque+/cursor=","25");
    expect(sent).toEqual([{ status:200,payload:{ items:[],next_cursor:null } }]);
  });
});
