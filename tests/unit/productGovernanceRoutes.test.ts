import { describe,expect,it,vi } from "vitest";
import { createProductGovernanceRoutes } from "../../server/api/routes/product-governance-routes.ts";

describe("product governance routes",()=>{
  it("forwards exact product mutation keys and emits a verifiable receipt",async()=>{
    const key="f7000000-0000-4000-8000-000000000007",body={name:"P",idempotency_key:key},createProductMutation=vi.fn(async()=>({item:{id:"product"},key,replayed:true}));const service=new Proxy({createProductMutation} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[],setHeader=vi.fn();
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>body,send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("http://test/api/products")});
    expect(createProductMutation).toHaveBeenCalledWith({id:"merchant"},body,key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(sent).toEqual([{status:201,payload:{id:"product"}}]);
  });
  it("routes variant combination generation before a variant id mutation",async()=>{
    const key="f9000000-0000-4000-8000-000000000009",body={axes:[],idempotency_key:key},generateVariantsMutation=vi.fn(async()=>({item:{items:[],skipped:0},key,replayed:false}));const service=new Proxy({generateVariantsMutation} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[],setHeader=vi.fn();
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>body,send:(_res,status,payload)=>sent.push({status,payload})});
    const productId="f8000000-0000-4000-8000-000000000008";await route({req:{method:"POST",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL(`http://test/api/merchant/products/${productId}/variants/generate`)});
    expect(generateVariantsMutation).toHaveBeenCalledWith({id:"merchant"},productId,body,key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(sent).toEqual([{status:201,payload:{items:[],skipped:0}}]);
  });
  it("forwards strict product variant pagination scope",async()=>{
    const listVariants=vi.fn(async()=>({items:[],next_cursor:null,has_more:false}));const service=new Proxy({listVariants} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})});
    const productId="f8100000-0000-4000-8000-000000000008";await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL(`http://test/api/merchant/products/${productId}/variants?cursor=variant_cursor&limit=17`)});
    expect(listVariants).toHaveBeenCalledWith({id:"merchant"},productId,"variant_cursor","17");expect(sent).toEqual([{status:200,payload:{items:[],next_cursor:null,has_more:false}}]);
  });
  it("forwards independent inventory alert and movement continuations",async()=>{
    const listInventoryAlerts=vi.fn(async()=>({summary:{total:0,out_of_stock:0,critical:0,low:0},items:[],next_cursor:null,has_more:false})),listInventoryMovements=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),service=new Proxy({listInventoryAlerts,listInventoryMovements} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[],route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("http://test/api/merchant/inventory-alerts?cursor=alert_cursor&limit=13")});await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("http://test/api/merchant/inventory-movements?cursor=movement_cursor&limit=17")});
    expect(listInventoryAlerts).toHaveBeenCalledWith({id:"merchant"},"alert_cursor","13");expect(listInventoryMovements).toHaveBeenCalledWith({id:"merchant"},"movement_cursor","17");expect(sent.map(item=>(item as {status:number}).status)).toEqual([200,200]);
  });
  it("forwards strict merchant product page scope to the service",async()=>{
    const listMerchantProducts=vi.fn(async()=>({items:[],next_cursor:null,has_more:false}));const service=new Proxy({listMerchantProducts} as Record<string,unknown>,{get(target,key){return target[key as string]||vi.fn();}}) as never;const sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("http://test/api/merchant/products?status=draft&cursor=opaque_cursor&limit=17")});
    expect(listMerchantProducts).toHaveBeenCalledWith({id:"merchant"},"draft","opaque_cursor","17",null);expect(sent).toEqual([{status:200,payload:{items:[],next_cursor:null,has_more:false}}]);
  });
  it("forwards the administrator review queue continuation scope",async()=>{
    const listReviewQueue=vi.fn(async()=>({items:[],next_cursor:null,has_more:false}));const service=new Proxy({listReviewQueue} as Record<string,unknown>,{get(target,key){return target[key as string]||vi.fn();}}) as never;const sent:unknown[]=[];
    const route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"admin"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"GET",headers:{}} as never,res:{} as never,url:new URL("http://test/api/admin/product-reviews?status=suspended&cursor=review_cursor&limit=19")});
    expect(listReviewQueue).toHaveBeenCalledWith({id:"admin"},"suspended","review_cursor","19",null,null);expect(sent).toEqual([{status:200,payload:{items:[],next_cursor:null,has_more:false}}]);
  });
  it("forwards exact review keys and emits a verifiable replay receipt",async()=>{
    const key="fa900000-0000-4000-8000-000000000009",body={decision:"approve",review_version_id:"faa00000-0000-4000-8000-00000000000a",idempotency_key:key},reviewProduct=vi.fn(async()=>({item:{id:"product"},key,replayed:true})),service=new Proxy({reviewProduct} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[],setHeader=vi.fn(),route=createProductGovernanceRoutes({service,authenticate:async()=>({id:"reviewer"}),readJsonBody:async()=>body,send:(_res,status,payload)=>sent.push({status,payload})});
    await route({req:{method:"PATCH",headers:{"idempotency-key":key}} as never,res:{setHeader} as never,url:new URL("http://test/api/admin/product-reviews/fab00000-0000-4000-8000-00000000000b")});
    expect(reviewProduct).toHaveBeenCalledWith({id:"reviewer"},"fab00000-0000-4000-8000-00000000000b",body,key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(sent).toEqual([{status:200,payload:{id:"product"}}]);
  });
});
