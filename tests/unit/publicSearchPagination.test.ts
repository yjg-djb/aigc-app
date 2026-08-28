import { describe,expect,it } from "vitest";

import { mergePublicSearchPages } from "../../apps/mobile/src/features/content/publicSearchPagination.ts";
import type { PublicSearchPage, PublicSearchResult } from "../../apps/mobile/src/shared/catalog/publicCatalogTypes.ts";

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

describe("public search pagination", () => {
  it("deduplicates repeated boundaries while retaining equal ids from different resource types", () => {
    const product = result("product","40000000-0000-4000-8000-000000000001","星环商品");
    const first = page([product,result("store",product.id,"星环店铺")],"cursor-1",["星环"]);
    const merged = mergePublicSearchPages(first,page([
      product,
      result("content","50000000-0000-4000-8000-000000000001","星环作品"),
    ],null,["星环","星环作品"]));

    expect(merged.items.map((item) => `${item.type}:${item.id}`)).toEqual([
      `product:${product.id}`,
      `store:${product.id}`,
      "content:50000000-0000-4000-8000-000000000001",
    ]);
    expect(merged.suggestions).toEqual(["星环","星环作品"]);
    expect(merged.meta.resultCount).toBe(3);
    expect(merged.nextCursor).toBeNull();
  });
});
