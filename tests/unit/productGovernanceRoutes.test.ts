import { describe,expect,it,vi } from "vitest";
import { createProductGovernanceRoutes } from "../../server/api/routes/product-governance-routes.ts";

describe("product governance routes",()=>{
  it("injects an Idempotency-Key into product writes",async()=>{
    const createProduct=vi.fn(async(_principal:unknown,body:unknown)=>body);const service=new Proxy({createProduct} as Record<string,unknown>,{get(target,key){return target[key as string]||vi.fn();}}) as never;const sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({name:"P"}),send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"POST",headers:{"idempotency-key":"f7000000-0000-4000-8000-000000000007"}} as never,res:{} as never,url:new URL("http://test/api/products")});
    expect(sent).toEqual([{status:201,payload:{name:"P",idempotency_key:"f7000000-0000-4000-8000-000000000007"}}]);
  });
  it("routes variant combination generation before a variant id mutation",async()=>{
    const generateVariants=vi.fn(async(_principal:unknown,_id:string,body:unknown)=>body);const service=new Proxy({generateVariants} as Record<string,unknown>,{get(target,key){return target[key as string]||vi.fn();}}) as never;const sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({axes:[]}),send:(_res,status,payload)=>sent.push({status,payload})});
    const productId="f8000000-0000-4000-8000-000000000008";await route({req:{method:"POST",headers:{"idempotency-key":"f9000000-0000-4000-8000-000000000009"}} as never,res:{} as never,url:new URL(`http://test/api/merchant/products/${productId}/variants/generate`)});
    expect(generateVariants).toHaveBeenCalledWith({id:"merchant"},productId,{axes:[],idempotency_key:"f9000000-0000-4000-8000-000000000009"});expect(sent[0]).toMatchObject({status:201});
  });
  it("forwards strict merchant product page scope to the service",async()=>{
    const listMerchantProducts=vi.fn(async()=>({items:[],next_cursor:null,has_more:false}));const service=new Proxy({listMerchantProducts} as Record<string,unknown>,{get(target,key){return target[key as string]||vi.fn();}}) as never;const sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("http://test/api/merchant/products?status=draft&cursor=opaque_cursor&limit=17")});
    expect(listMerchantProducts).toHaveBeenCalledWith({id:"merchant"},"draft","opaque_cursor","17");expect(sent).toEqual([{status:200,payload:{items:[],next_cursor:null,has_more:false}}]);
  });
  it("forwards the administrator review queue continuation scope",async()=>{
    const listReviewQueue=vi.fn(async()=>({items:[],next_cursor:null,has_more:false}));const service=new Proxy({listReviewQueue} as Record<string,unknown>,{get(target,key){return target[key as string]||vi.fn();}}) as never;const sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"admin"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("http://test/api/admin/product-reviews?status=suspended&cursor=review_cursor&limit=19")});
    expect(listReviewQueue).toHaveBeenCalledWith({id:"admin"},"suspended","review_cursor","19");expect(sent).toEqual([{status:200,payload:{items:[],next_cursor:null,has_more:false}}]);
  });
});
