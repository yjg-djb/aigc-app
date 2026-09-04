import { beforeEach,describe,expect,it,vi } from "vitest";

const { ApiRequestError,apiRequest,apiRequestWithMetadata } = vi.hoisted(() => ({
  ApiRequestError:class extends Error{
    readonly status:number;readonly code:string|null;readonly traceId:string|null;
    constructor(message:string,status:number,code:string|null,traceId:string|null){super(message);this.status=status;this.code=code;this.traceId=traceId;}
  },
  apiRequest:vi.fn(),apiRequestWithMetadata:vi.fn(),
}));
vi.mock("../../src/app/services/httpClient",() => ({ ApiRequestError,apiRequest,apiRequestWithMetadata }));

import {
  getProductCommerceDetail,
  listProducts,
  listProductCategorySchemas,
  listMerchantProducts,
  listMerchantPolicyOptions,
  listProductReviews,
  reviewProduct,
  reviewProductsBatch,
  createProduct,
  createMerchantProductVariant,
  deleteMerchantProductVariant,
  listMerchantProductVariants,
  updateMerchantProduct,
  updateMerchantProductVariant,
} from "../../src/app/features/catalog/api";
import { searchDiscovery } from "../../src/app/features/discover/api";
import { getPublicMarketExperience } from "../../src/app/features/marketplace/api";

describe("public catalog feature APIs", () => {
  beforeEach(() => {
    apiRequest.mockReset();
    apiRequest.mockResolvedValue({ items:[] });
    apiRequestWithMetadata.mockReset();
    apiRequestWithMetadata.mockResolvedValue({data:{},status:200,requestId:"catalog-request",idempotencyKey:null,idempotencyReplayed:null});
  });

  it("keeps category and product detail contracts in their feature", async () => {
    await listProductCategorySchemas();
    await getProductCommerceDetail("product/id",{
      variantCursor:"variant+/cursor=",variantLimit:20,reviewCursor:"opaque+/cursor=",reviewLimit:6,
    });
    expect(apiRequest).toHaveBeenNthCalledWith(1,"/api/product-categories?limit=20");
    expect(apiRequestWithMetadata).toHaveBeenCalledWith(
      "/api/products/product%2Fid/detail?variantCursor=variant%2B%2Fcursor%3D&variantLimit=20&reviewCursor=opaque%2B%2Fcursor%3D&reviewLimit=6",
    );
  });

  it("requires exact anonymous product detail transport evidence",async()=>{
    apiRequestWithMetadata.mockResolvedValueOnce({data:{},status:206,requestId:"partial-request",idempotencyKey:null,idempotencyReplayed:null})
      .mockResolvedValueOnce({data:{},status:200,requestId:"   ",idempotencyKey:null,idempotencyReplayed:null});
    await expect(getProductCommerceDetail("product-1")).rejects.toMatchObject({
      status:206,code:"PUBLIC_PRODUCT_DETAIL_PRESENTATION_METADATA_INVALID",traceId:"partial-request",
    });
    await expect(getProductCommerceDetail("product-1")).rejects.toMatchObject({
      status:200,code:"PUBLIC_PRODUCT_DETAIL_PRESENTATION_METADATA_INVALID",traceId:null,
    });
  });

  it("encodes public product, discovery search, and market cursors with distinct presentation scopes", async () => {
    apiRequestWithMetadata
      .mockResolvedValueOnce({data:{items:[],next_cursor:null},status:200,requestId:"products-request"})
      .mockResolvedValueOnce({data:{items:[],suggestions:[],meta:{}},status:200,requestId:"search-request"})
      .mockResolvedValueOnce({data:{items:[],next_cursor:null},status:200,requestId:"market-request"});
    await expect(listProducts({cursor:"product+/cursor=",limit:50})).resolves.toMatchObject({
      evidence:{auth:"none",scope:"public-product-page",requestId:"products-request"},
    });
    await searchDiscovery({ query:"星环 戒指",type:"product",cursor:"opaque+/cursor=",limit:12 });
    await getPublicMarketExperience("opaque+/cursor=",50);
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(
      1,
      "/api/products?limit=50&cursor=product%2B%2Fcursor%3D",
    );
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(
      2,
      "/api/search?q=%E6%98%9F%E7%8E%AF+%E6%88%92%E6%8C%87&type=product&limit=12&cursor=opaque%2B%2Fcursor%3D",
    );
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(
      3,
      "/api/market/experience?limit=50&cursor=opaque%2B%2Fcursor%3D",
    );
  });

  it("rejects missing or non-200 public collection transport evidence",async()=>{
    apiRequestWithMetadata
      .mockResolvedValueOnce({data:{items:[],next_cursor:null},status:206,requestId:"products-partial"})
      .mockResolvedValueOnce({data:{items:[],suggestions:[],meta:{}},status:200,requestId:"  "})
      .mockResolvedValueOnce({data:{items:[],next_cursor:null},status:204,requestId:"market-empty"});
    await expect(listProducts()).rejects.toMatchObject({
      code:"PUBLIC_PRODUCT_PAGE_PRESENTATION_METADATA_INVALID",status:206,traceId:"products-partial",
    });
    await expect(searchDiscovery({query:"星环"})).rejects.toMatchObject({
      code:"PUBLIC_SEARCH_PRESENTATION_METADATA_INVALID",status:200,traceId:null,
    });
    await expect(getPublicMarketExperience()).rejects.toMatchObject({
      code:"PUBLIC_MARKET_EXPERIENCE_PRESENTATION_METADATA_INVALID",status:204,traceId:"market-empty",
    });
  });

  it("rejects invalid public collection page sizes before transport",async()=>{
    await expect(listProducts({limit:0})).rejects.toMatchObject({code:"PUBLIC_PRODUCT_PAGE_SIZE_INVALID",status:0});
    await expect(searchDiscovery({query:"星环",limit:21})).rejects.toMatchObject({code:"PUBLIC_SEARCH_PAGE_SIZE_INVALID",status:0});
    await expect(getPublicMarketExperience(null,1.5)).rejects.toMatchObject({code:"PUBLIC_MARKET_EXPERIENCE_PAGE_SIZE_INVALID",status:0});
    expect(apiRequestWithMetadata).not.toHaveBeenCalled();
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

  it("encodes bounded variant pages and binds variant writes to one caller-owned key and version",async()=>{
    const key="c3000000-0000-4000-8000-000000000003",deleteKey="c4000000-0000-4000-8000-000000000004",input={name:"黑色",sku:null,barcode:null,image_url:null,attributes:{颜色:"黑色"},price:99,stock:3,low_stock_threshold:5,weight_grams:null,manufacturing_spec:{}},version="2026-09-02T00:00:00.123456Z";
    apiRequest.mockResolvedValueOnce({items:[],next_cursor:null,has_more:false});apiRequestWithMetadata.mockResolvedValueOnce({data:{id:"variant-1"},idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:{id:"variant-1"},idempotencyKey:key,idempotencyReplayed:true}).mockResolvedValueOnce({data:{id:"variant-1"},idempotencyKey:deleteKey,idempotencyReplayed:false});
    await listMerchantProductVariants("product/id",{cursor:"opaque+/cursor=",limit:17});await createMerchantProductVariant("product/id",input,key);await updateMerchantProductVariant("product/id","variant/id",input,version,key);await deleteMerchantProductVariant("product/id","variant/id",version,deleteKey);
    expect(apiRequest).toHaveBeenCalledWith("/api/merchant/products/product%2Fid/variants?limit=17&cursor=opaque%2B%2Fcursor%3D");expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/merchant/products/product%2Fid/variants",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,"/api/merchant/products/product%2Fid/variants/variant%2Fid",{method:"PATCH",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,expected_updated_at:version,idempotency_key:key})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(3,"/api/merchant/products/product%2Fid/variants/variant%2Fid",{method:"DELETE",headers:{"Idempotency-Key":deleteKey},body:JSON.stringify({expected_updated_at:version,idempotency_key:deleteKey})});
  });

  it("fails explicitly when a variant receipt is missing or belongs to another intent",async()=>{
    const key="c3000000-0000-4000-8000-000000000003",input={name:"黑色",sku:null,barcode:null,image_url:null,attributes:{},price:99,stock:3,low_stock_threshold:5,weight_grams:null,manufacturing_spec:{}};apiRequestWithMetadata.mockResolvedValueOnce({data:{id:"variant-1"},idempotencyKey:"different",idempotencyReplayed:false}).mockResolvedValueOnce({data:{id:"variant-1"},idempotencyKey:key,idempotencyReplayed:null});
    await expect(createMerchantProductVariant("product-1",input,key)).rejects.toThrow("商品规格幂等回执无效");await expect(deleteMerchantProductVariant("product-1","variant-1","2026-09-02T00:00:00.000000Z",key)).rejects.toThrow("商品规格幂等回执无效");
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
