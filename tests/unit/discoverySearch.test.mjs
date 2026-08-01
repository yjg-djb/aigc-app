import { describe,expect,it } from "vitest";

import {
  decodeSearchCursor,
  encodeSearchCursor,
  normalizeSearchQuery,
  recordLocalSearch,
  searchLocalDiscovery,
} from "../../server/services/discovery-search.mjs";

const currentQualification="2099-12-31T23:59:59.000Z";
const expiredQualification="2020-01-01T00:00:00.000Z";

function fixture() {
  return {
    profiles:[
      { id:"11111111-1111-4111-8111-111111111111",display_name:"北线设计师",bio:"机能服装创作者",updated_at:"2026-07-30T09:00:00.000Z" },
      { id:"22222222-2222-4222-8222-222222222222",display_name:"私密作者",bio:"不可检索" },
    ],
    stores:[
      { id:"33333333-3333-4333-8333-333333333333",name:"北线实验室",description:"机能服装店铺",status:"active",qualification_expires_at:currentQualification,updated_at:"2026-07-30T08:00:00.000Z" },
      { id:"44444444-4444-4444-8444-444444444444",name:"过期店铺",description:"机能服装",status:"active",qualification_expires_at:expiredQualification,updated_at:"2026-07-30T08:00:00.000Z" },
    ],
    products:[
      { id:"55555555-5555-4555-8555-555555555555",store_id:"33333333-3333-4333-8333-333333333333",name:"机能城市夹克",description:"防水通勤",category:"服装",cover_url:"/jacket.webp",base_price:899,currency:"CNY",customizable:true,status:"active",updated_at:"2026-07-30T07:00:00.000Z" },
      { id:"66666666-6666-4666-8666-666666666666",store_id:"44444444-4444-4444-8444-444444444444",name:"机能过期商品",description:"不应出现",category:"服装",status:"active",updated_at:"2026-07-30T07:00:00.000Z" },
      { id:"77777777-7777-4777-8777-777777777777",name:"下架机能商品",description:"不应出现",category:"服装",status:"inactive",updated_at:"2026-07-30T07:00:00.000Z" },
    ],
    creations:[
      { id:"88888888-8888-4888-8888-888888888888",user_id:"11111111-1111-4111-8111-111111111111",public_title:"机能夹克拆解",public_body:"城市通勤设计过程",content_kind:"video",cover_asset_ref:null,publication_status:"published",moderation_status:"active",visibility:"public",published_at:"2026-07-30T06:00:00.000Z" },
      { id:"99999999-9999-4999-8999-999999999999",user_id:"22222222-2222-4222-8222-222222222222",public_title:"机能私密草稿",public_body:"不应出现",publication_status:"draft",moderation_status:"active",visibility:"private",published_at:null },
    ],
  };
}

describe("unified discovery search",()=>{
  it("normalizes input and treats wildcard characters as literal text",()=>{
    expect(normalizeSearchQuery("  ＩＤＯ   夹克  ")).toBe("IDO 夹克");
    expect(()=>normalizeSearchQuery("\u0000bad")).toThrowError(expect.objectContaining({ code:"DISCOVERY_SEARCH_QUERY_INVALID" }));
    expect(searchLocalDiscovery(fixture(),{ query:"机能%",type:"all",limit:12 })).toEqual([]);
  });

  it("returns only public content and currently qualified commerce resources",()=>{
    const results=searchLocalDiscovery(fixture(),{ query:"机能",type:"all",limit:20 });
    expect(results.map(item=>`${item.resource_type}:${item.title}`)).toEqual(expect.arrayContaining([
      "content:机能夹克拆解",
      "product:机能城市夹克",
      "store:北线实验室",
      "creator:北线设计师",
    ]));
    expect(results.some(item=>/过期|下架|私密/u.test(item.title))).toBe(false);
  });

  it("uses an opaque stable cursor for deterministic pagination",()=>{
    const first=searchLocalDiscovery(fixture(),{ query:"机能",type:"all",limit:1 });
    expect(first).toHaveLength(2);
    const cursorValue=encodeSearchCursor(first[0]);
    expect(cursorValue).toBeTruthy();
    const cursor=decodeSearchCursor(cursorValue);
    const second=searchLocalDiscovery(fixture(),{ query:"机能",type:"all",cursor,limit:1 });
    expect(second[0]).not.toMatchObject({ resource_type:first[0].resource_type,resource_id:first[0].resource_id });
  });

  it("bounds private history per account and keeps aggregate telemetry anonymous",()=>{
    const db={ searchHistory:[],searchEvents:[] };
    for (let index=0;index<25;index+=1) recordLocalSearch(db,{ userId:"account-a",query:`关键词 ${index}`,type:"all",resultCount:index,latencyMs:50,outcome:"results" });
    recordLocalSearch(db,{ userId:"account-b",query:"另一账号",type:"product",resultCount:1,latencyMs:120,outcome:"results" });

    expect(db.searchHistory.filter(item=>item.user_id === "account-a")).toHaveLength(20);
    expect(db.searchHistory.filter(item=>item.user_id === "account-b")).toHaveLength(1);
    expect(db.searchEvents).toHaveLength(26);
    expect(db.searchEvents.every(item=>!("user_id" in item) && !("query_text" in item))).toBe(true);
    expect(db.searchEvents[0].query_fingerprint).toMatch(/^[0-9a-f]{64}$/u);
  });
});
