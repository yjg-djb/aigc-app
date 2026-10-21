import { describe,expect,it } from "vitest";

import {
  initialPublicProductDetailView,
  mergePublicProductReviewPage,
  mergePublicProductVariantPage,
} from "../../apps/mobile/src/features/market/publicProductReviewPagination.ts";
import type { PublicProductDetail } from "../../apps/mobile/src/shared/catalog/publicCatalogTypes.ts";

const productId = "10000000-0000-4000-8000-000000000001";

function detail(ids: readonly string[], nextCursor: string | null, overrides: {
  readonly productPriceVersion?: string;
  readonly reviewTotal?: number;
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly checkedAt?: string;
} = {}): PublicProductDetail {
  const reviewTotal = overrides.reviewTotal ?? 4;
  return {
    customization:{ verifiedByStore:true,processes:["数码直喷"],options:[{ label:"图案位置",options:["左胸","后背"] }] },
    product:{
      id:productId,storeId:null,name:"熔岩雪脊滑雪服",category:"滑雪服",resourceType:"product",
      description:"三层防水机能套装",coverUrl:null,gallery:[],basePrice:1280,currency:"CNY",
      deliveryDays:{ minimum:7,maximum:14 },afterSalesSummary:"支持质量问题售后",
      shipping:{ method:"快递",fee:0 },priceVersion:overrides.productPriceVersion ?? "price-v1",
      priceUpdatedAt:"2026-09-04T01:00:00.000Z",customizable:true,
      metadata:overrides.metadata ?? { material:"三层防水",season:"冬季" },store:null,
    },
    variants:{ total:2,items:[],nextCursor:"variant-cursor-1" },
    commerce:{
      checkedAt:overrides.checkedAt ?? "2026-09-04T01:01:00.000Z",deliveryDays:{ minimum:7,maximum:14 },
      afterSalesSummary:"支持质量问题售后",shipping:{ method:"快递",fee:0 },
      priceVersion:"price-v1",priceUpdatedAt:"2026-09-04T01:00:00.000Z",
    },
    reviews:{
      average:4.8,total:reviewTotal,nextCursor,
      items:ids.map((id,index)=>({
        id,reviewerName:`用户 ${id}`,rating:5,body:`评价 ${index}`,
        publishedAt:`2026-09-04T01:0${index}:00.000Z`,
      })),
    },
  };
}

describe("public product review pagination",()=>{
  it("strictly appends a disjoint page and accepts equivalent metadata key order",()=>{
    const first=initialPublicProductDetailView(detail(["review-1","review-2"],"cursor-1"));
    const next=detail(["review-3"],"cursor-2",{ metadata:{ season:"冬季",material:"三层防水" },checkedAt:"2026-09-04T01:02:00.000Z" });
    const merged=mergePublicProductReviewPage(first,"cursor-1",next,"trace-next",100);
    expect(merged.reviews.items.map(review=>review.id)).toEqual(["review-1","review-2","review-3"]);
    expect(merged.reviews.nextCursor).toBe("cursor-2");
    expect(merged.reviews.capped).toBe(false);
    expect(merged.product).toBe(first.product);
    expect(merged.customization).toBe(first.customization);
  });

  it("rejects cross-page overlap, stale ownership and a stalled cursor",()=>{
    const first=initialPublicProductDetailView(detail(["review-1"],"cursor-1"));
    expect(()=>mergePublicProductReviewPage(first,"other-cursor",detail(["review-2"],null),"trace-next",100))
      .toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_INVALID" }));
    expect(()=>mergePublicProductReviewPage(first,"cursor-1",detail(["review-1"],null),"trace-next",100))
      .toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_INVALID" }));
    expect(()=>mergePublicProductReviewPage(first,"cursor-1",detail(["review-2"],"cursor-1"),"trace-next",100))
      .toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_INVALID" }));
  });

  it("rejects product, commerce, or review-summary drift between pages",()=>{
    const first=initialPublicProductDetailView(detail(["review-1"],"cursor-1"));
    expect(()=>mergePublicProductReviewPage(first,"cursor-1",detail(["review-2"],null,{ productPriceVersion:"price-v2" }),"trace-scope",100))
      .toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_SCOPE_MISMATCH",traceId:"trace-scope" }));
    expect(()=>mergePublicProductReviewPage(first,"cursor-1",detail(["review-2"],null,{ reviewTotal:5 }),"trace-scope",100))
      .toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_REVIEW_CONTINUATION_SCOPE_MISMATCH" }));
  });

  it("caps retained reviews and removes continuation at the device bound",()=>{
    const first=initialPublicProductDetailView(detail(["review-1"],"cursor-1",{ reviewTotal:2 }));
    const merged=mergePublicProductReviewPage(first,"cursor-1",detail(["review-2"],"cursor-2",{ reviewTotal:2 }),"trace-next",2);
    expect(merged.reviews.items).toHaveLength(2);
    expect(merged.reviews.nextCursor).toBeNull();
    expect(merged.reviews.capped).toBe(true);
  });
});

describe("public product variant pagination",()=>{
  it("strictly appends disjoint variants while retaining loaded reviews",()=>{
    const firstDetail=detail(["review-1"],null);
    const variant=(id:string)=>({ id,productId,name:id,imageUrl:null,attributes:{ size:id },price:100,priceVersion:"price-v1",stock:2 });
    const first=initialPublicProductDetailView({ ...firstDetail,variants:{ total:2,items:[variant("variant-1")],nextCursor:"variant-cursor-1" } });
    const page={ ...detail(["review-first-page"],null),variants:{ total:2,items:[variant("variant-2")],nextCursor:null } };
    const merged=mergePublicProductVariantPage(first,"variant-cursor-1",page,"trace-variant",500);
    expect(merged.variants.items.map(item=>item.id)).toEqual(["variant-1","variant-2"]);
    expect(merged.variants.nextCursor).toBeNull();
    expect(merged.reviews).toBe(first.reviews);
    expect(merged.customization).toBe(first.customization);
  });

  it("rejects overlapping or authority-drifted variant continuations",()=>{
    const variant={ id:"variant-1",productId,name:"规格",imageUrl:null,attributes:{},price:100,priceVersion:"price-v1",stock:2 };
    const first=initialPublicProductDetailView({ ...detail([],null),variants:{ total:2,items:[variant],nextCursor:"variant-cursor-1" } });
    expect(()=>mergePublicProductVariantPage(first,"variant-cursor-1",{
      ...detail([],null),variants:{ total:2,items:[variant],nextCursor:null },
    },"trace-variant",500)).toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_INVALID" }));
    expect(()=>mergePublicProductVariantPage(first,"variant-cursor-1",{
      ...detail([],null),variants:{ total:3,items:[],nextCursor:null },
    },"trace-variant",500)).toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_SCOPE_MISMATCH" }));
    expect(()=>mergePublicProductVariantPage(first,"variant-cursor-1",{
      ...detail([],null),variants:{ total:2,items:[],nextCursor:null },
    },"trace-variant",500)).toThrow(expect.objectContaining({ code:"PUBLIC_PRODUCT_VARIANT_CONTINUATION_INVALID" }));
  });
});
