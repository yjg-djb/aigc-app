import { describe,expect,it,vi } from "vitest";

import { createMerchantCatalogRoutes } from "../../server/api/routes/merchant-catalog-routes.ts";

function request(path: string,method: string,headers: Record<string,string>={}) { return { method,headers } as never; }

describe("merchant catalog routes",()=>{
  it("keeps import status and injects the idempotency header",async()=>{
    const executeProductImport=vi.fn(async(_principal: unknown,body: unknown)=>({ body }));
    const service=new Proxy({ executeProductImport } as Record<string,unknown>,{ get(target,key) { return target[key as string] || vi.fn(); } }) as never;
    const sent: unknown[]=[];
    const route=createMerchantCatalogRoutes({ service,authenticate:async()=>({ id:"merchant" }),readJsonBody:async()=>({ items:[{ name:"A" }] }),send:(_res,status,payload)=>sent.push({ status,payload }) });
    await expect(route({ req:request("/api/products/import","POST",{ "idempotency-key":"d8000000-0000-4000-8000-000000000008" }),res:{} as never,url:new URL("http://test/api/products/import") })).resolves.toBe(true);
    expect(sent).toEqual([{ status:202,payload:{ body:{ items:[{ name:"A" }],idempotency_key:"d8000000-0000-4000-8000-000000000008" } } }]);
  });

  it("forwards the caller key and returns a verifiable store governance receipt",async()=>{
    const key="d9000000-0000-4000-8000-000000000009",transitionStore=vi.fn(async(_principal:unknown,_id:string,_body:unknown,header:unknown)=>({ item:{ id:"store-1",status:"active" },key:String(header),replayed:false }));
    const service=new Proxy({ transitionStore } as Record<string,unknown>,{ get(target,name){return target[name as string]||vi.fn();} }) as never;
    const sent:unknown[]=[],headers=new Map<string,string>();
    const route=createMerchantCatalogRoutes({service,authenticate:async()=>({id:"reviewer"}),readJsonBody:async()=>({decision:"approve",idempotency_key:key}),send:(_res,status,payload)=>sent.push({status,payload})});
    const res={setHeader:(name:string,value:string)=>headers.set(name,value)} as never;
    await expect(route({req:request("/api/admin/store-applications/store-1","PATCH",{"idempotency-key":key}),res,url:new URL("http://test/api/admin/store-applications/store-1")})).resolves.toBe(true);
    expect(transitionStore).toHaveBeenCalledWith({id:"reviewer"},"store-1",{decision:"approve",idempotency_key:key},key);
    expect(headers).toEqual(new Map([["X-Idempotency-Key",key],["X-Idempotency-Replayed","false"]]));
    expect(sent).toEqual([{status:200,payload:{id:"store-1",status:"active"}}]);
  });

  it("forwards queue and history continuation parameters without changing scope",async()=>{
    const listStoreApplications=vi.fn(async()=>({items:[],has_more:false,next_cursor:null})),getStoreApplicationHistory=vi.fn(async()=>({items:[],has_more:false,next_cursor:null})),service=new Proxy({listStoreApplications,getStoreApplicationHistory} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[];
    const route=createMerchantCatalogRoutes({service,authenticate:async()=>({id:"reader"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})}),res={} as never;
    await route({req:request("/api/admin/store-applications","GET"),res,url:new URL("http://test/api/admin/store-applications?status=active&qualification=current&limit=13&cursor=queue-cursor")});
    await route({req:request("/api/admin/store-applications/store-1/history","GET"),res,url:new URL("http://test/api/admin/store-applications/store-1/history?limit=17&cursor=history-cursor")});
    expect(listStoreApplications).toHaveBeenCalledWith({id:"reader"},{status:"active",qualification:"current",cursor:"queue-cursor",limit:"13"});
    expect(getStoreApplicationHistory).toHaveBeenCalledWith({id:"reader"},"store-1",{cursor:"history-cursor",limit:"17"});expect(sent).toHaveLength(2);
  });
});
