import { describe,expect,it } from "vitest";

import { apiProductToItem } from "../../src/app/features/marketplace/model";
import { mergeProductPages } from "../../src/app/features/catalog/useCatalog";
import { mergeSearchPage } from "../../src/app/features/discover/useUnifiedSearch";
import { mergeExperiencePage } from "../../src/app/features/marketplace/useMarketExperience";
import type { MarketApiProduct } from "../../src/app/features/catalog/types";
import type { DiscoverySearchPage,DiscoverySearchResult } from "../../src/app/features/discover/types";
import type { PublicMarketExperience } from "../../src/app/features/marketplace/types";

function product(id:string):MarketApiProduct{
  return{id,name:`商品 ${id}`,category:"戒指",resource_type:"product",base_price:99};
}

function result(id:string):DiscoverySearchResult{
  return{
    type:"product",id,title:`商品 ${id}`,subtitle:"店铺",badge:"戒指",score:1,
    target:{type:"product",resource_id:id},
  };
}

function searchPage(
  items:DiscoverySearchResult[],
  nextCursor:string|null,
  authenticated=false,
):DiscoverySearchPage{
  return{
    items,next_cursor:nextCursor,suggestions:[],
    meta:{query:"星环",type:"all",result_count:items.length,latency_bucket:"lt_100ms",authenticated},
  };
}

function experience(itemId:string,nextCursor:string|null,cacheVersion="cache-1"):PublicMarketExperience{
  return{
    version:{
      id:"version-1",version_no:1,label:"九月精选",status:"published",cache_version:cacheVersion,
      layout:{},effective_from:"2026-09-01T00:00:00.000Z",effective_until:null,
      published_at:"2026-09-01T00:00:00.000Z",source:"database",
    },
    items:[{
      id:itemId,item_key:`section-${itemId}`,item_type:"section",sort_order:1,store_id:null,
      title:"精选栏目",subtitle:"星环",asset_url:null,payload:{},
    }],
    next_cursor:nextCursor,fallback:false,
  };
}

describe("web public presentation pagination",()=>{
  it("rejects an overlapping product continuation and preserves its response trace",()=>{
    const duplicate=product("product-1");
    expect(()=>mergeProductPages(
      [apiProductToItem(duplicate)],
      {items:[duplicate],next_cursor:null},
      "product-cursor",
      "product-request-2",
    )).toThrow(expect.objectContaining({
      code:"PUBLIC_PRODUCT_CONTINUATION_INVALID",traceId:"product-request-2",
    }));
  });

  it("rejects search overlap and optional-auth scope drift independently",()=>{
    const first=result("product-1");
    const current={
      items:[first],nextCursor:"search-cursor",suggestions:[],meta:searchPage([first],"search-cursor").meta,
    };
    expect(()=>mergeSearchPage(current,searchPage([first],null),"search-cursor","search-request-2"))
      .toThrow(expect.objectContaining({code:"PUBLIC_SEARCH_CONTINUATION_INVALID",traceId:"search-request-2"}));
    expect(()=>mergeSearchPage(current,searchPage([result("product-2")],null,true),"search-cursor","search-request-3"))
      .toThrow(expect.objectContaining({code:"PUBLIC_SEARCH_CONTINUATION_SCOPE_MISMATCH",traceId:"search-request-3"}));
  });

  it("rejects market overlap and published-version drift instead of silently deduplicating",()=>{
    const current=experience("section-1","market-cursor");
    expect(()=>mergeExperiencePage(current,experience("section-1",null),"market-cursor","market-request-2"))
      .toThrow(expect.objectContaining({code:"PUBLIC_MARKET_EXPERIENCE_CONTINUATION_INVALID",traceId:"market-request-2"}));
    expect(()=>mergeExperiencePage(current,experience("section-2",null,"cache-2"),"market-cursor","market-request-3"))
      .toThrow(expect.objectContaining({code:"PUBLIC_MARKET_EXPERIENCE_CONTINUATION_SCOPE_MISMATCH",traceId:"market-request-3"}));
  });
});
