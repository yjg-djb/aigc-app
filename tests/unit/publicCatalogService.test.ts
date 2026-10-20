import { describe,expect,it,vi } from "vitest";

import {
  decodeMarketCursor,
  decodeProductCategoryCursor,
  decodeProductCursor,
  decodeReviewCursor,
  decodeVariantCursor,
  decodeSearchCursor,
  encodeMarketCursor,
  encodeProductCategoryCursor,
  encodeProductCursor,
  encodeReviewCursor,
  encodeVariantCursor,
  encodeSearchCursor,
  normalizeSearchQuery,
  normalizeMarketLimit,
  normalizeProductCategoryLimit,
  normalizeProductLimit,
  normalizeReviewLimit,
  normalizeVariantLimit,
  type PublicProduct,
} from "../../server/context/public-catalog.ts";
import { createPublicCatalogService } from "../../server/orchestration/public-catalog-service.ts";
import { createPublicCatalogRoutes } from "../../server/api/routes/public-catalog-routes.ts";
import { createMemoryCatalogReadRepository } from "../../server/storage/memory/catalog-read-repository.ts";

const productId = "40000000-0000-4000-8000-000000000001";
const reviewId = "60000000-0000-4000-8000-000000000001";
const marketItemId = "80000000-0000-4000-8000-000000000001";
const marketVersion = {
  id:"70000000-0000-4000-8000-000000000001",version_no:1,label:"八月精选",status:"published" as const,
  cache_version:"71000000-0000-4000-8000-000000000001",layout:{},effective_from:"2026-08-01T00:00:00.000Z",
  effective_until:null,published_at:"2026-08-01T00:00:00.000Z",
};
const product: PublicProduct = {
  id:productId,store_id:null,sku:null,name:"星环戒指",category:"戒指",category_id:null,brand_id:null,ip_license_id:null,
  catalog_attributes:{},resource_type:"product",description:"纪念星轨设计",cover_url:null,gallery:[],base_price:199,
  currency:"CNY",delivery_min_days:7,delivery_max_days:14,after_sales_summary:"支持质量问题售后",shipping_method:"快递",
  shipping_fee:0,price_version:"price-v1",price_updated_at:"2026-08-01T00:00:00.000Z",customizable:true,
  customization_schema:{},status:"active",metadata:{},created_at:"2026-08-01T00:00:00.000Z",
  updated_at:"2026-08-01T00:00:00.000Z",product_variants:[{
    id:"50000000-0000-4000-8000-000000000001",product_id:productId,name:"12 号",sku:"RING-12",barcode:null,
    image_url:null,attributes:{ size:"12" },price:219,price_version:"price-v2",price_updated_at:"2026-08-01T00:00:00.000Z",
    stock:8,low_stock_threshold:2,weight_grams:null,manufacturing_spec:{},created_at:"2026-08-01T00:00:00.000Z",
    updated_at:"2026-08-01T00:00:00.000Z",
  }],stores:null,
};

describe("public catalog context", () => {
  it("strictly bounds and round-trips public category pages",()=>{
    const cursor=encodeProductCategoryCursor(10,"戒指","30000000-0000-4000-8000-000000000001");expect(decodeProductCategoryCursor(cursor)).toEqual({sortOrder:10,name:"戒指",id:"30000000-0000-4000-8000-000000000001"});expect(normalizeProductCategoryLimit(null)).toBe(20);expect(()=>normalizeProductCategoryLimit("51")).toThrow(expect.objectContaining({code:"PRODUCT_CATEGORY_PAGE_LIMIT_INVALID"}));expect(()=>decodeProductCategoryCursor(`${cursor}broken`)).toThrow(expect.objectContaining({code:"PRODUCT_CATEGORY_CURSOR_INVALID"}));
  });
  it("strictly bounds public review pages",()=>{
    expect(normalizeReviewLimit(null)).toBe(6);
    expect(normalizeReviewLimit("20")).toBe(20);
    expect(()=>normalizeReviewLimit("0")).toThrow(expect.objectContaining({code:"PUBLIC_PRODUCT_REVIEW_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizeReviewLimit("21")).toThrow(expect.objectContaining({code:"PUBLIC_PRODUCT_REVIEW_PAGE_LIMIT_INVALID"}));
    expect(()=>normalizeReviewLimit("1.5")).toThrow(expect.objectContaining({code:"PUBLIC_PRODUCT_REVIEW_PAGE_LIMIT_INVALID"}));
  });
  it("strictly bounds public variant pages",()=>{
    expect(normalizeVariantLimit(null)).toBe(20);
    expect(normalizeVariantLimit("20")).toBe(20);
    for (const value of ["0","21","1.5"]) {
      expect(()=>normalizeVariantLimit(value)).toThrow(expect.objectContaining({code:"PUBLIC_PRODUCT_VARIANT_PAGE_LIMIT_INVALID"}));
    }
  });
  it("round-trips stable product, review, search, and market cursors", () => {
    const productTimestamp = "2026-08-01 00:00:00.000123+00";
    expect(decodeProductCursor(encodeProductCursor(productTimestamp,productId))).toEqual({
      at:productTimestamp,id:productId,
    });
    const review = {
      id:reviewId,product_id:productId,reviewer_name:"测试用户",rating:5,body:"很好",
      published_at:"2026-08-01T00:00:00.000123Z",
    };
    const reviewCursor=encodeReviewCursor(review,productId);
    expect(decodeReviewCursor(reviewCursor,productId)).toEqual({
      at:review.published_at,id:reviewId,
    });
    expect(()=>decodeReviewCursor(reviewCursor,"40000000-0000-4000-8000-000000000002"))
      .toThrow(expect.objectContaining({code:"INVALID_REVIEW_CURSOR"}));
    const variantCursor=encodeVariantCursor({ at:"2026-08-01T00:00:00.000123Z",id:product.product_variants[0]!.id },productId);
    expect(decodeVariantCursor(variantCursor,productId)).toEqual({
      at:"2026-08-01T00:00:00.000123Z",id:product.product_variants[0]!.id,
    });
    expect(()=>decodeVariantCursor(variantCursor,"40000000-0000-4000-8000-000000000002"))
      .toThrow(expect.objectContaining({code:"INVALID_VARIANT_CURSOR"}));
    const search = {
      resource_type:"product" as const,resource_id:productId,title:"星环戒指",subtitle:"星环商店",
      image_ref:null,badge:"戒指",score:12,sort_at:"2026-08-01T00:00:00.000Z",metadata:{},
    };
    const searchCursor = encodeSearchCursor(search,"星环","all");
    expect(decodeSearchCursor(searchCursor,"星环","all")).toEqual({
      scope:expect.any(String),score:12,at:search.sort_at,type:"product",id:productId,
    });
    expect(() => decodeSearchCursor(searchCursor,"雪服","all")).toThrow("搜索分页游标无效");
    expect(() => decodeSearchCursor(searchCursor,"星环","product")).toThrow("搜索分页游标无效");
    const market = {
      id:marketItemId,item_key:"star-store",item_type:"store" as const,sort_order:10,
      store_id:null,title:"星环商店",subtitle:"",asset_url:null,payload:{},is_enabled:true,store:null,
    };
    expect(decodeMarketCursor(encodeMarketCursor(marketVersion,market))).toEqual({
      versionId:marketVersion.id,cacheVersion:marketVersion.cache_version,sortOrder:10,id:marketItemId,
    });
  });

  it("normalizes search text and rejects control characters", () => {
    expect(normalizeSearchQuery("  星环   戒指 ")).toBe("星环 戒指");
    expect(() => normalizeSearchQuery("星环\u0000戒指")).toThrow("搜索关键词");
  });

  it("enforces strict public product page sizes and opaque cursor versions", () => {
    expect(normalizeProductLimit(null)).toBe(20);
    expect(normalizeProductLimit("50")).toBe(50);
    for (const value of ["0","51","1.5","invalid"]) {
      expect(() => normalizeProductLimit(value)).toThrow("商品分页数量");
    }
    const invalidVersion = Buffer.from(JSON.stringify({ v:2,at:"2026-08-01T00:00:00Z",id:productId }),"utf8").toString("base64url");
    expect(() => decodeProductCursor(invalidVersion)).toThrow("商品分页游标无效");
  });

  it("enforces strict market page sizes and versioned cursor payloads", () => {
    expect(normalizeMarketLimit(null)).toBe(40);
    expect(normalizeMarketLimit("50")).toBe(50);
    for (const value of ["0","51","1.5","invalid"]) {
      expect(() => normalizeMarketLimit(value)).toThrow("市场分页数量");
    }
    const legacyCursor = Buffer.from(JSON.stringify({ sortOrder:10,id:marketItemId }),"utf8").toString("base64url");
    expect(() => decodeMarketCursor(legacyCursor)).toThrow("市场分页游标不正确");
    expect(() => decodeMarketCursor("not/a/base64url/cursor")).toThrow("市场分页游标不正确");
  });
});

describe("public catalog service with memory repository", () => {
  it("returns lightweight list rows and one full memory detail snapshot", async () => {
    const reviews = [
      { id:"60000000-0000-4000-8000-000000000003",product_id:productId,reviewer_name:"用户丙",rating:3,body:"一般",published_at:"2026-08-03T00:00:00.000000Z" },
      { id:"60000000-0000-4000-8000-000000000002",product_id:productId,reviewer_name:"用户乙",rating:4,body:"不错",published_at:"2026-08-02T00:00:00.000000Z" },
      { id:reviewId,product_id:productId,reviewer_name:"用户甲",rating:5,body:"很好",published_at:"2026-08-01T00:00:00.000000Z" },
    ];
    const repository=createMemoryCatalogReadRepository({ products:[product],reviews });
    const service=createPublicCatalogService(repository,()=>"2026-09-04T00:00:00.000Z");
    await expect(repository.listProducts(null,20)).resolves.toEqual({
      items:[expect.objectContaining({ id:productId,variant_count:1,has_variants:true })],nextCursor:null,
    });
    expect((await repository.listProducts(null,20)).items[0]).not.toHaveProperty("product_variants");
    const { product_variants,...productBase }=product;
    const first=await repository.readProductDetailSnapshot(productId,null,2,null,2);
    expect(first).toEqual({
      product:productBase,
      variants:{ items:product_variants,total:1,cursorSources:[{ at:product_variants[0]!.created_at,id:product_variants[0]!.id }] },
      reviews:{ items:reviews.slice(0,2),summary:{ average:4,total:3 } },
    });
    const second=await repository.readProductDetailSnapshot(
      productId,null,2,{ at:reviews[1]!.published_at,id:reviews[1]!.id },2,
    );
    expect(second).toMatchObject({ product:productBase,variants:{ total:1 },reviews:{ items:[reviews[2]],summary:{ average:4,total:3 } } });
    await expect(repository.readProductDetailSnapshot(
      "40000000-0000-4000-8000-000000000099",null,2,null,2,
    )).resolves.toBeNull();
    const projected=await service.productDetail(productId,null,"20",null,"2");
    expect(projected.product).not.toHaveProperty("product_variants");
    expect(projected).toMatchObject({ variants:{ total:1,items:[{ id:product_variants[0]!.id }],next_cursor:null } });
  });

  it("returns stable discovery pagination without a database", async () => {
    const candidates = [
      {
        resource_type:"product" as const,resource_id:productId,title:"星环戒指",subtitle:"星环商店",
        image_ref:"/product-assets/ring.webp",badge:"戒指",score:12,
        sort_at:"2026-08-01T00:00:00.000Z",
        metadata:{ category:"戒指",base_price:199,currency:"CNY",customizable:true },
      },
      {
        resource_type:"store" as const,resource_id:"20000000-0000-4000-8000-000000000001",
        title:"星环商店",subtitle:"设计戒指",image_ref:null,badge:"品牌店铺",score:7,
        sort_at:"2026-07-31T00:00:00.000Z",metadata:{},
      },
    ];
    const service = createPublicCatalogService(createMemoryCatalogReadRepository({ searchCandidates:candidates }));
    const first = await service.search({ query:"星环",type:"all",cursor:null,limit:"1",authenticated:false });
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({ type:"product",title:"星环戒指" });
    expect(first.next_cursor).toBeTruthy();
    const second = await service.search({ query:"星环",type:"all",cursor:first.next_cursor,limit:"1",authenticated:false });
    expect(second.items[0]).toMatchObject({ type:"store",title:"星环商店" });
  });

  it("uses the explicit release fallback when no market version is published", async () => {
    const service = createPublicCatalogService(createMemoryCatalogReadRepository({}));
    await expect(service.marketExperience(null,"40")).resolves.toMatchObject({
      fallback:true,items:[],version:{ source:"release_fallback",label:"IDO 市场基线" },
    });
  });

  it("keeps market pages on one published version", async () => {
    const items = [10,20,30].map((sortOrder,index) => ({
      id:`80000000-0000-4000-8000-${String(index+1).padStart(12,"0")}`,
      item_key:`section-${index}`,item_type:"section" as const,sort_order:sortOrder,store_id:null,
      title:`栏目 ${index}`,subtitle:"",asset_url:null,payload:{},is_enabled:true,store:null,
    }));
    const service = createPublicCatalogService(createMemoryCatalogReadRepository({ marketExperience:{ version:marketVersion,items } }));
    const first = await service.marketExperience(null,"1");
    expect(first.items).toHaveLength(1);
    expect(first.next_cursor).toBeTruthy();
    const second = await service.marketExperience(first.next_cursor,"1");
    expect(second.items[0]).toMatchObject({ id:items[1]!.id });

    const changed = { ...marketVersion,id:"70000000-0000-4000-8000-000000000002",version_no:2 };
    const changedService = createPublicCatalogService(createMemoryCatalogReadRepository({ marketExperience:{ version:changed,items } }));
    await expect(changedService.marketExperience(first.next_cursor,"1"))
      .rejects.toMatchObject({ code:"MARKET_EXPERIENCE_VERSION_CHANGED" });
  });
});

describe("public catalog routes", () => {
  it("forwards the opaque product cursor and strict page size", async () => {
    const listProducts = vi.fn(async () => ({ items:[],next_cursor:null }));
    const sent: unknown[] = [];
    const route = createPublicCatalogRoutes({ listProducts } as never,(_response,status,payload) => sent.push({ status,payload }));
    const handled = await route({
      req:{ method:"GET",headers:{} } as never,
      res:{} as never,
      url:new URL("http://test/api/products?cursor=opaque%2B%2Fcursor%3D&limit=25"),
    });
    expect(handled).toBe(true);
    expect(listProducts).toHaveBeenCalledWith("opaque+/cursor=","25");
    expect(sent).toEqual([{ status:200,payload:{ items:[],next_cursor:null } }]);
  });

  it("forwards independent product variant and review page controls",async()=>{
    const productDetail=vi.fn(async()=>({ product:{ id:productId } }));
    const sent:unknown[]=[];
    const route=createPublicCatalogRoutes({ productDetail } as never,(_response,status,payload)=>sent.push({status,payload}));
    const handled=await route({
      req:{ method:"GET",headers:{} } as never,res:{} as never,
      url:new URL(`http://test/api/products/${productId}/detail?variantCursor=variant-cursor&variantLimit=17&reviewCursor=review-cursor&reviewLimit=5`),
    });
    expect(handled).toBe(true);
    expect(productDetail).toHaveBeenCalledWith(productId,"variant-cursor","17","review-cursor","5");
    expect(sent).toEqual([{ status:200,payload:{ product:{ id:productId } } }]);
  });

  it("uses distinct ETags for distinct pages of the same market version", async () => {
    const marketExperience = vi.fn(async (cursor: string | null) => ({
      version:{ cache_version:marketVersion.cache_version },
      items:[{ id:cursor ? "page-2" : "page-1" }],
      next_cursor:cursor ? null : "cursor-2",
      fallback:false,
    }));
    const route = createPublicCatalogRoutes({ marketExperience } as never,vi.fn());
    const headers: string[] = [];
    const response = () => ({
      writeHead(_status: number, values: Record<string,string>) { headers.push(values.ETag); },
      end() { return undefined; },
    });
    await route({
      req:{ method:"GET",headers:{} } as never,
      res:response() as never,
      url:new URL("http://test/api/market/experience?limit=1"),
    });
    await route({
      req:{ method:"GET",headers:{} } as never,
      res:response() as never,
      url:new URL("http://test/api/market/experience?limit=1&cursor=cursor-2"),
    });
    expect(headers).toHaveLength(2);
    expect(headers[0]).not.toBe(headers[1]);
  });
  it("serves one store's page only for an active store, paging its own products", async () => {
    const storeId="20000000-0000-4000-8000-000000000001", other="20000000-0000-4000-8000-000000000002";
    const store={ id:storeId,name:"星环商店",store_type:"brand" as const,status:"active" };
    const own=(index:number)=>({ ...product,id:`40000000-0000-4000-8000-00000000001${index}`,store_id:storeId,stores:store,
      created_at:`2026-08-0${index}T00:00:00.000Z` });
    const service=createPublicCatalogService(createMemoryCatalogReadRepository({ products:[own(1),own(2),own(3),
      { ...product,store_id:other,stores:{ ...store,id:other } },
      { ...product,id:"40000000-0000-4000-8000-000000000099",store_id:"20000000-0000-4000-8000-000000000003",
        stores:{ ...store,id:"20000000-0000-4000-8000-000000000003",status:"suspended" } }] }));
    const first=await service.storefront(storeId.toUpperCase(),null,"2");
    expect(first.store).toEqual({ id:storeId,name:"星环商店",store_type:"brand",description:null,logo_url:null });
    expect(first.items.map(item=>item.id)).toEqual([own(3).id,own(2).id]);
    expect(first.items[0]).not.toHaveProperty("product_variants");
    const second=await service.storefront(storeId,first.next_cursor,"2");
    expect(second.items.map(item=>item.id)).toEqual([own(1).id]);
    expect(second.next_cursor).toBeNull();
    await expect(service.storefront("20000000-0000-4000-8000-000000000003",null,null)).rejects.toMatchObject({ statusCode:404,code:"STORE_NOT_FOUND" });
    await expect(service.storefront("20000000-0000-4000-8000-000000000404",null,null)).rejects.toMatchObject({ statusCode:404,code:"STORE_NOT_FOUND" });
    await expect(service.storefront("not-a-store",null,null)).rejects.toMatchObject({ statusCode:400,code:"INVALID_RESOURCE_ID" });
    await expect(service.storefront(storeId,null,"51")).rejects.toThrow("商品分页数量");
  });

  it("routes the public storefront path to the service", async () => {
    const storefront=vi.fn(async () => ({ store:{ id:"s" },items:[],next_cursor:null }));
    const route=createPublicCatalogRoutes({ storefront } as never,(res,status,body) => { (res as unknown as { sent:unknown }).sent={ status,body }; });
    const res={} as { sent?:unknown };
    await expect(route({ req:{ method:"GET",headers:{} } as never,res:res as never,
      url:new URL("http://test/api/stores/20000000-0000-4000-8000-000000000001/storefront?limit=10&cursor=c1") })).resolves.toBe(true);
    expect(storefront).toHaveBeenCalledWith("20000000-0000-4000-8000-000000000001","c1","10");
    expect(res.sent).toEqual({ status:200,body:{ store:{ id:"s" },items:[],next_cursor:null } });
  });
});
