import { describe,expect,it } from "vitest";

import {
  fallbackMarketExperience,
  isAllowedMarketAsset,
  normalizeMarketExperienceDraft,
  parseMarketExperienceCursor,
  projectPublicMarketExperience,
} from "../../server/services/market-experience.mjs";

describe("versioned market experience",()=>{
  it("allows only reviewed asset origins and bounded draft inputs",()=>{
    expect(isAllowedMarketAsset("/brand/ido-app-icon.svg")).toBe(true);
    expect(isAllowedMarketAsset("https://images.unsplash.com/photo-1")).toBe(true);
    expect(isAllowedMarketAsset("https://tracker.example/collect.png")).toBe(false);
    expect(()=>normalizeMarketExperienceDraft({ label:"版本",reason:"例行更新",idempotency_key:"idem-123456",items:[{ item_key:"intro",item_type:"brand_intro",title:"介绍",asset_url:"javascript:alert(1)" }] })).toThrowError(expect.objectContaining({ code:"MARKET_EXPERIENCE_INVALID" }));
  });

  it("filters unqualified stores and removes them from IP bindings",()=>{
    const version={ id:"11111111-1111-4111-8111-111111111111",version_no:2,label:"测试",status:"published",cache_version:"22222222-2222-4222-8222-222222222222",layout:{},effective_from:"2026-01-01T00:00:00.000Z",effective_until:null,published_at:"2026-01-01T00:00:00.000Z" };
    const rows=[
      { id:"33333333-3333-4333-8333-333333333333",item_key:"valid-store",item_type:"store",sort_order:10,store_id:"44444444-4444-4444-8444-444444444444",title:"有效店",subtitle:"",asset_url:null,payload:{},is_enabled:true,stores:{ id:"44444444-4444-4444-8444-444444444444",name:"有效店",store_type:"merchant",status:"active",qualification_expires_at:"2099-01-01T00:00:00.000Z" } },
      { id:"55555555-5555-4555-8555-555555555555",item_key:"expired-store",item_type:"store",sort_order:20,store_id:"66666666-6666-4666-8666-666666666666",title:"过期店",subtitle:"",asset_url:null,payload:{},is_enabled:true,stores:{ id:"66666666-6666-4666-8666-666666666666",name:"过期店",store_type:"merchant",status:"active",qualification_expires_at:"2020-01-01T00:00:00.000Z" } },
      { id:"77777777-7777-4777-8777-777777777777",item_key:"topic",item_type:"topic",sort_order:30,store_id:null,title:"主题",subtitle:"",asset_url:null,payload:{ store_ids:["valid-store","expired-store"] },is_enabled:true },
    ];
    const result=projectPublicMarketExperience(version,rows);
    expect(result.items.map(item=>item.item_key)).toEqual(["valid-store","topic"]);
    expect(result.items[1].payload.store_ids).toEqual(["valid-store"]);
  });

  it("uses a stable compound cursor and provides a release fallback",()=>{
    const first=fallbackMarketExperience({ limit:2 });
    expect(first.fallback).toBe(true);
    expect(first.items).toHaveLength(2);
    expect(first.next_cursor).toBeTruthy();
    expect(parseMarketExperienceCursor(first.next_cursor)).toMatchObject({ sortOrder:10 });
    const second=fallbackMarketExperience({ cursor:parseMarketExperienceCursor(first.next_cursor),limit:2 });
    expect(second.items[0].id).not.toBe(first.items[0].id);
  });
});
