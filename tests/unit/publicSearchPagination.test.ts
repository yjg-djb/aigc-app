import { describe,expect,it } from "vitest";

import { mergePublicSearchPages, type PublicSearchViewPage } from "../../apps/mobile/src/features/content/publicSearchPagination.ts";
import type { PublicSearchPage, PublicSearchResult } from "../../apps/mobile/src/shared/catalog/publicCatalogTypes.ts";

const presentationEvidence = {
  auth:"optional" as const,scope:"public-search" as const,clientRequestId:"client-search",
  requestId:"server-search",traceId:"trace-search",
};
const continuationEvidence = { ...presentationEvidence,requestId:"server-search-next",traceId:"trace-search-next" };

function result(type: PublicSearchResult["type"], id: string, title: string): PublicSearchResult {
  return {
    type,id,title,subtitle:"",imageUrl:null,badge:"",score:1,
    target:{ type,resourceId:id },
  };
}

function page(items: readonly PublicSearchResult[], nextCursor: string | null, suggestions: readonly string[]): PublicSearchPage {
  return {
    items,nextCursor,suggestions,
    meta:{ query:"星环",type:"all",resultCount:items.length,latencyBucket:"lt_100ms",authenticated:false },
  };
}

function firstPage(items: readonly PublicSearchResult[], nextCursor: string | null, suggestions: readonly string[]): PublicSearchViewPage {
  return { ...page(items, nextCursor, suggestions), capped: false,presentationEvidence };
}

describe("public search pagination", () => {
  it("merges disjoint pages while retaining equal ids from different resource types", () => {
    const product = result("product","40000000-0000-4000-8000-000000000001","星环商品");
    const first = firstPage([product,result("store",product.id,"星环店铺")],"cursor-1",["星环"]);
    const merged = mergePublicSearchPages(first,"cursor-1",page([
      result("content","50000000-0000-4000-8000-000000000001","星环作品"),
    ],null,["星环","星环作品"]),continuationEvidence,100);

    expect(merged.items.map((item) => `${item.type}:${item.id}`)).toEqual([
      `product:${product.id}`,
      `store:${product.id}`,
      "content:50000000-0000-4000-8000-000000000001",
    ]);
    expect(merged.suggestions).toEqual(["星环","星环作品"]);
    expect(merged.meta.resultCount).toBe(3);
    expect(merged.nextCursor).toBeNull();
    expect(merged.capped).toBe(false);
    expect(merged.presentationEvidence).toEqual(continuationEvidence);
  });

  it("rejects cross-page overlap and a stalled cursor", () => {
    const product = result("product","40000000-0000-4000-8000-000000000001","星环商品");
    const first = firstPage([product],"cursor-1",["星环"]);
    expect(() => mergePublicSearchPages(first,"cursor-1",page([product],null,["星环"]),continuationEvidence,100))
      .toThrow(expect.objectContaining({ code:"DISCOVERY_SEARCH_CONTINUATION_INVALID" }));
    expect(() => mergePublicSearchPages(first,"cursor-1",page([
      result("content","50000000-0000-4000-8000-000000000001","星环作品"),
    ],"cursor-1",["星环作品"]),continuationEvidence,100)).toThrow(expect.objectContaining({ code:"DISCOVERY_SEARCH_CONTINUATION_INVALID" }));
  });

  it("rejects query, type, or authentication scope drift", () => {
    const first = firstPage([result("product","40000000-0000-4000-8000-000000000001","星环商品")],"cursor-1",["星环"]);
    const next = page([result("content","50000000-0000-4000-8000-000000000001","星环作品")],null,["星环作品"]);
    expect(() => mergePublicSearchPages(first,"cursor-1",{
      ...next,
      meta:{ ...next.meta,authenticated:true },
    },continuationEvidence,100)).toThrow(expect.objectContaining({ code:"DISCOVERY_SEARCH_CONTINUATION_SCOPE_MISMATCH" }));
  });

  it("caps retained results, continuation, and suggestions", () => {
    const first = firstPage([result("product","40000000-0000-4000-8000-000000000001","星环商品")],"cursor-1",Array.from({ length:15 },(_,index)=>`建议 ${index}`));
    const merged = mergePublicSearchPages(first,"cursor-1",page([
      result("content","50000000-0000-4000-8000-000000000001","星环作品"),
    ],"cursor-2",Array.from({ length:10 },(_,index)=>`补充 ${index}`)),continuationEvidence,2);
    expect(merged.items).toHaveLength(2);
    expect(merged.suggestions).toHaveLength(20);
    expect(merged.nextCursor).toBeNull();
    expect(merged.capped).toBe(true);
  });
});
