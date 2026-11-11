import { describe,expect,it } from "vitest";

import { buildConnectedMarketRows } from "../../apps/mobile/src/features/market/connectedMarketRows.ts";
import { mergeMarketExperiencePages, type MarketExperienceView } from "../../apps/mobile/src/features/market/marketExperiencePagination.ts";
import { mergeMarketProductPage } from "../../apps/mobile/src/features/market/marketProductPagination.ts";
import type { ConnectedMarketData } from "../../apps/mobile/src/features/market/marketCatalogTypes.ts";
import type { PublicMarketExperience,PublicProductListItem } from "../../apps/mobile/src/shared/catalog/publicCatalogTypes.ts";

const version = {
  id:"70000000-0000-4000-8000-000000000001",number:1,label:"八月精选",
  cacheVersion:"71000000-0000-4000-8000-000000000001",source:"database" as const,
};
const productPresentationEvidence = {
  auth:"none" as const,scope:"public-product-page" as const,clientRequestId:"client-products",
  requestId:"server-products",traceId:"trace-products",
};
const experiencePresentationEvidence = {
  auth:"none" as const,scope:"public-market-experience" as const,clientRequestId:"client-market",
  requestId:"server-market",traceId:"trace-market",
};

function experience(ids: readonly string[],nextCursor: string | null): PublicMarketExperience {
  return {
    version,nextCursor,fallback:false,
    items:ids.map((id,index) => ({
      id,key:`section-${id}`,type:"section" as const,sortOrder:index,storeId:null,
      title:`市场栏目 ${index}`,subtitle:index === 1 ? "雪山" : "星环",assetUrl:null,payload:{},
    })),
  };
}

function firstExperience(ids: readonly string[], nextCursor: string | null): MarketExperienceView {
  return { ...experience(ids, nextCursor), capped:false };
}

function product(id: string,name: string): PublicProductListItem {
  return {
    id,storeId:null,name,category:"戒指",resourceType:"product",description:"星环设计",coverUrl:null,
    gallery:[],basePrice:199,currency:"CNY",deliveryDays:{ minimum:1,maximum:2 },
    afterSalesSummary:"支持质量问题售后",shipping:{ method:"快递",fee:0 },
    priceVersion:"72000000-0000-4000-8000-000000000001",priceUpdatedAt:"2026-08-01T00:00:00.000Z",
    customizable:false,metadata:{},variantCount:0,hasVariants:false,store:null,
  };
}

describe("mobile market experience pagination", () => {
  it("merges disjoint boundaries and preserves the original version authority", () => {
    const first = firstExperience([
      "80000000-0000-4000-8000-000000000001",
      "80000000-0000-4000-8000-000000000002",
    ],"cursor-1");
    const next = experience([
      "80000000-0000-4000-8000-000000000003",
    ],null);
    const merged = mergeMarketExperiencePages(first,"cursor-1",next,100);
    expect(merged.items.map(item => item.id)).toEqual([
      "80000000-0000-4000-8000-000000000001",
      "80000000-0000-4000-8000-000000000002",
      "80000000-0000-4000-8000-000000000003",
    ]);
    expect(merged.version).toEqual(first.version);
    expect(merged.nextCursor).toBeNull();
    expect(merged.capped).toBe(false);
  });

  it("rejects overlapping products, columns, and stalled cursors", () => {
    const itemId = "80000000-0000-4000-8000-000000000001";
    const first = firstExperience([itemId],"cursor-1");
    expect(() => mergeMarketExperiencePages(first,"cursor-1",experience([itemId],null),100))
      .toThrow(expect.objectContaining({ code:"MARKET_EXPERIENCE_CONTINUATION_INVALID" }));
    const firstProduct = product("40000000-0000-4000-8000-000000000001","星环戒指");
    expect(() => mergeMarketProductPage([firstProduct],"cursor-1",{ items:[firstProduct],nextCursor:null },100))
      .toThrow(expect.objectContaining({ code:"MARKET_PRODUCT_CONTINUATION_INVALID" }));
  });

  it("caps product and experience collections independently", () => {
    const first = firstExperience(["80000000-0000-4000-8000-000000000001"],"cursor-1");
    expect(mergeMarketExperiencePages(first,"cursor-1",experience(["80000000-0000-4000-8000-000000000002"],"cursor-2"),2))
      .toMatchObject({ items:{ length:2 },nextCursor:null,capped:true });
    expect(mergeMarketProductPage(
      [product("40000000-0000-4000-8000-000000000001","星环戒指")],
      "cursor-1",
      { items:[product("40000000-0000-4000-8000-000000000002","雪山戒指")],nextCursor:"cursor-2" },
      2,
    )).toMatchObject({ products:{ length:2 },nextCursor:null,capped:true });
  });

  it("builds one heterogeneous list and switches product grouping for large text", () => {
    const data: ConnectedMarketData = {
      experience:firstExperience([
        "80000000-0000-4000-8000-000000000001",
        "80000000-0000-4000-8000-000000000002",
      ],"cursor-1"),
      products:[
        product("40000000-0000-4000-8000-000000000001","星环戒指"),
        product("40000000-0000-4000-8000-000000000002","雪山戒指"),
      ],
      nextProductCursor:null,
      productsCapped:false,
      productPresentationEvidence,
      experiencePresentationEvidence,
    };
    const twoColumns = buildConnectedMarketRows(data,"",2);
    expect(twoColumns.map(row => row.kind)).toEqual([
      "experience-heading","experience","experience","experience-pagination","catalog-heading","product-row",
    ]);
    expect(twoColumns.find(row => row.kind === "product-row")).toMatchObject({ products:{ length:2 } });

    const oneColumn = buildConnectedMarketRows(data,"雪山",1);
    expect(oneColumn.filter(row => row.kind === "experience")).toHaveLength(1);
    expect(oneColumn.filter(row => row.kind === "product-row")).toHaveLength(1);
    expect(oneColumn.find(row => row.kind === "product-row")).toMatchObject({ products:{ length:1 } });
  });
});
