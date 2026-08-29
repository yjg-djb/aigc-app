import { describe,expect,it } from "vitest";

import { buildConnectedMarketRows } from "../../apps/mobile/src/features/market/connectedMarketRows.ts";
import { mergeMarketExperiencePages } from "../../apps/mobile/src/features/market/marketExperiencePagination.ts";
import type { ConnectedMarketData } from "../../apps/mobile/src/features/market/useMarketCatalog.ts";
import type { PublicMarketExperience,PublicProduct } from "../../apps/mobile/src/shared/catalog/publicCatalogTypes.ts";

const version = {
  id:"70000000-0000-4000-8000-000000000001",number:1,label:"八月精选",
  cacheVersion:"71000000-0000-4000-8000-000000000001",source:"database" as const,
};

function experience(ids: readonly string[],nextCursor: string | null): PublicMarketExperience {
  return {
    version,nextCursor,fallback:false,
    items:ids.map((id,index) => ({
      id,key:`section-${index}`,type:"section" as const,sortOrder:index,storeId:null,
      title:`市场栏目 ${index}`,subtitle:index === 1 ? "雪山" : "星环",assetUrl:null,payload:{},
    })),
  };
}

function product(id: string,name: string): PublicProduct {
  return {
    id,storeId:null,name,category:"戒指",resourceType:"product",description:"星环设计",coverUrl:null,
    gallery:[],basePrice:199,currency:"CNY",deliveryDays:{ minimum:1,maximum:2 },
    afterSalesSummary:"支持质量问题售后",shipping:{ method:"快递",fee:0 },
    priceVersion:"72000000-0000-4000-8000-000000000001",priceUpdatedAt:"2026-08-01T00:00:00.000Z",
    customizable:false,metadata:{},variants:[],store:null,
  };
}

describe("mobile market experience pagination", () => {
  it("deduplicates repeated boundaries and preserves the original version authority", () => {
    const first = experience([
      "80000000-0000-4000-8000-000000000001",
      "80000000-0000-4000-8000-000000000002",
    ],"cursor-1");
    const next = experience([
      "80000000-0000-4000-8000-000000000002",
      "80000000-0000-4000-8000-000000000003",
    ],null);
    const merged = mergeMarketExperiencePages(first,next);
    expect(merged.items.map(item => item.id)).toEqual([
      "80000000-0000-4000-8000-000000000001",
      "80000000-0000-4000-8000-000000000002",
      "80000000-0000-4000-8000-000000000003",
    ]);
    expect(merged.version).toEqual(first.version);
    expect(merged.nextCursor).toBeNull();
  });

  it("builds one heterogeneous list and switches product grouping for large text", () => {
    const data: ConnectedMarketData = {
      experience:experience([
        "80000000-0000-4000-8000-000000000001",
        "80000000-0000-4000-8000-000000000002",
      ],"cursor-1"),
      products:[
        product("40000000-0000-4000-8000-000000000001","星环戒指"),
        product("40000000-0000-4000-8000-000000000002","雪山戒指"),
      ],
      nextProductCursor:null,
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
