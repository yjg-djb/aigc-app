import { beforeEach,describe,expect,it,vi } from "vitest";

const { apiRequest,apiRequestWithMetadata } = vi.hoisted(() => ({ apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn() }));
vi.mock("../../src/app/services/httpClient",() => ({ apiRequest,apiRequestWithMetadata }));

import {
  getProductCommerceDetail,
  listProductCategorySchemas,
  listMerchantProducts,
  listMerchantPolicyOptions,
  listProductReviews,
  reviewProduct,
  reviewProductsBatch,
  createProduct,
  updateMerchantProduct,
} from "../../src/app/features/catalog/api";
import { searchDiscovery } from "../../src/app/features/discover/api";
import { getPublicMarketExperience } from "../../src/app/features/marketplace/api";

describe("public catalog feature APIs", () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ items:[] });
    apiRequestWithMetadata.mockReset();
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

  it("pins merchant policy continuation to the exact store snapshot",async()=>{
    apiRequest.mockResolvedValueOnce({brands:[],licenses:[],checked_at:"2026-09-02T01:02:03.123456Z"});
    await listMerchantPolicyOptions({storeId:"store/id",collection:"licenses",licenseCursor:"opaque+/cursor=",checkedAt:"2026-09-02T01:02:03.123456Z",limit:17});
    expect(apiRequest).toHaveBeenCalledWith("/api/merchant/policy-options?store_id=store%2Fid&collection=licenses&limit=17&license_cursor=opaque%2B%2Fcursor%3D&checked_at=2026-09-02T01%3A02%3A03.123456Z");
  });

  it("sends caller-owned product keys in both bindings and verifies receipts",async()=>{
    const createKey="c1000000-0000-4000-8000-000000000001",updateKey="c2000000-0000-4000-8000-000000000002",product={name:"商品",category:"配饰",resource_type:"product" as const,base_price:99};
    apiRequestWithMetadata.mockResolvedValueOnce({data:{id:"product-1"},idempotencyKey:createKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:{id:"product-1"},idempotencyKey:updateKey,idempotencyReplayed:true});
    await createProduct(product,createKey);await updateMerchantProduct("product/id",{status:"draft"},"2026-09-02T00:00:00.000Z",updateKey);
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/products",{method:"POST",headers:{"Idempotency-Key":createKey},body:JSON.stringify({...product,idempotency_key:createKey})});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,"/api/merchant/products/product%2Fid",{method:"PATCH",headers:{"Idempotency-Key":updateKey},body:JSON.stringify({status:"draft",expected_updated_at:"2026-09-02T00:00:00.000Z",idempotency_key:updateKey})});
  });

  it("fails explicitly when a product mutation receipt is missing or changed",async()=>{
    const key="c1000000-0000-4000-8000-000000000001",product={name:"商品",category:"配饰",resource_type:"product" as const,base_price:99};
    apiRequestWithMetadata.mockResolvedValueOnce({data:{id:"product-1"},idempotencyKey:"different",idempotencyReplayed:false}).mockResolvedValueOnce({data:{id:"product-1"},idempotencyKey:key,idempotencyReplayed:null});
    await expect(createProduct(product,key)).rejects.toThrow("商品创建幂等回执无效");await expect(updateMerchantProduct("product-1",{status:"draft"},undefined,key)).rejects.toThrow("商品更新幂等回执无效");
  });

  it("encodes review continuation and preserves caller-owned write keys",async()=>{
    apiRequest.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false});apiRequestWithMetadata.mockResolvedValueOnce({data:{id:"product-1"},idempotencyKey:"single-key",idempotencyReplayed:false}).mockResolvedValueOnce({data:{batch:{}},idempotencyKey:"batch-key",idempotencyReplayed:true});
    await listProductReviews({status:"suspended",cursor:"review+/cursor=",limit:19});
    await reviewProduct("product/id","approve","checked","version-1","single-key");
    await reviewProductsBatch([{product_id:"product-1",review_version_id:"version-1"}],"reject","needs work","batch-key");
    expect(apiRequest).toHaveBeenNthCalledWith(1,"/api/admin/product-reviews?status=suspended&limit=19&cursor=review%2B%2Fcursor%3D");
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/admin/product-reviews/product%2Fid",{method:"PATCH",headers:{"Idempotency-Key":"single-key"},body:JSON.stringify({decision:"approve",reason:"checked",review_version_id:"version-1",idempotency_key:"single-key"})});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,"/api/admin/product-reviews/batch",{method:"POST",headers:{"Idempotency-Key":"batch-key"},body:JSON.stringify({items:[{product_id:"product-1",review_version_id:"version-1"}],decision:"reject",reason:"needs work",idempotency_key:"batch-key"})});
  });

  it("fails explicitly when a review response omits or changes its receipt",async()=>{
    apiRequestWithMetadata.mockResolvedValueOnce({data:{id:"product-1"},idempotencyKey:"different-key",idempotencyReplayed:false}).mockResolvedValueOnce({data:{batch:{}},idempotencyKey:"batch-key",idempotencyReplayed:null});
    await expect(reviewProduct("product-1","approve","checked","version-1","single-key")).rejects.toThrow("商品审核幂等回执无效");
    await expect(reviewProductsBatch([{product_id:"product-1",review_version_id:"version-1"}],"approve","checked","batch-key")).rejects.toThrow("批量商品审核幂等回执无效");
  });
});
