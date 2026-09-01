import { beforeEach,describe,expect,it,vi } from "vitest";

const { apiRequest } = vi.hoisted(() => ({ apiRequest:vi.fn() }));
vi.mock("../../src/app/services/httpClient",() => ({ apiRequest }));

import {
  getProductCommerceDetail,
  listProductCategorySchemas,
  listMerchantProducts,
  listProductReviews,
  reviewProduct,
  reviewProductsBatch,
} from "../../src/app/features/catalog/api";
import { searchDiscovery } from "../../src/app/features/discover/api";
import { getPublicMarketExperience } from "../../src/app/features/marketplace/api";

describe("public catalog feature APIs", () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ items:[] });
  });

  it("keeps category and product detail contracts in their feature", async () => {
    await listProductCategorySchemas();
    await getProductCommerceDetail("product/id",{ reviewCursor:"opaque+/cursor=",reviewLimit:6 });
    expect(apiRequest).toHaveBeenNthCalledWith(1,"/api/product-categories");
    expect(apiRequest).toHaveBeenNthCalledWith(
      2,
      "/api/products/product%2Fid/detail?reviewCursor=opaque%2B%2Fcursor%3D&reviewLimit=6",
    );
  });

  it("encodes discovery search and market cursors", async () => {
    apiRequest.mockResolvedValueOnce({ items:[],suggestions:[],meta:{} });
    await searchDiscovery({ query:"星环 戒指",type:"product",cursor:"opaque+/cursor=",limit:12 });
    await getPublicMarketExperience("opaque+/cursor=",50);
    expect(apiRequest).toHaveBeenNthCalledWith(
      1,
      "/api/search?q=%E6%98%9F%E7%8E%AF+%E6%88%92%E6%8C%87&type=product&limit=12&cursor=opaque%2B%2Fcursor%3D",
    );
    expect(apiRequest).toHaveBeenNthCalledWith(
      2,
      "/api/market/experience?limit=50&cursor=opaque%2B%2Fcursor%3D",
    );
  });

  it("encodes the bounded merchant product status page",async()=>{
    apiRequest.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false});
    await listMerchantProducts({status:"pending_review",cursor:"opaque+/cursor=",limit:17});
    expect(apiRequest).toHaveBeenCalledWith("/api/merchant/products?status=pending_review&limit=17&cursor=opaque%2B%2Fcursor%3D");
  });

  it("encodes review continuation and preserves caller-owned write keys",async()=>{
    apiRequest.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false}).mockResolvedValueOnce({id:"product-1"}).mockResolvedValueOnce({batch:{}});
    await listProductReviews({status:"suspended",cursor:"review+/cursor=",limit:19});
    await reviewProduct("product/id","approve","checked","version-1","single-key");
    await reviewProductsBatch([{product_id:"product-1",review_version_id:"version-1"}],"reject","needs work","batch-key");
    expect(apiRequest).toHaveBeenNthCalledWith(1,"/api/admin/product-reviews?status=suspended&limit=19&cursor=review%2B%2Fcursor%3D");
    expect(apiRequest).toHaveBeenNthCalledWith(2,"/api/admin/product-reviews/product%2Fid",{method:"PATCH",body:JSON.stringify({decision:"approve",reason:"checked",review_version_id:"version-1",idempotency_key:"single-key"})});
    expect(apiRequest).toHaveBeenNthCalledWith(3,"/api/admin/product-reviews/batch",{method:"POST",body:JSON.stringify({items:[{product_id:"product-1",review_version_id:"version-1"}],decision:"reject",reason:"needs work",idempotency_key:"batch-key"})});
  });
});
