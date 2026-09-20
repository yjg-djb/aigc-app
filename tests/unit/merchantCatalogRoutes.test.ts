import { describe,expect,it,vi } from "vitest";

import { createMerchantCatalogRoutes } from "../../server/api/routes/merchant-catalog-routes.ts";

function request(path: string,method: string,headers: Record<string,string>={}) { return { method,headers } as never; }

describe("merchant catalog routes",()=>{
  it.each([undefined,null,"",123,"a".repeat(63)])("rejects missing or malformed review revision %s before invoking the service",async revision=>{
    const transitionStore=vi.fn(),updateStoreQualification=vi.fn(),service=new Proxy({transitionStore,updateStoreQualification} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never;
    const route=createMerchantCatalogRoutes({service,authenticate:async()=>({id:"reviewer"}),readJsonBody:async()=>({decision:"approve",expected_revision:revision}),send:vi.fn()});
    await expect(route({req:request("/api/admin/store-applications/store-1","PATCH"),res:{} as never,url:new URL("http://test/api/admin/store-applications/store-1")})).rejects.toMatchObject({statusCode:400,code:"STORE_GOVERNANCE_REVISION_REQUIRED"});
    await expect(route({req:request("/api/admin/store-applications/store-1/qualification","PATCH"),res:{} as never,url:new URL("http://test/api/admin/store-applications/store-1/qualification")})).rejects.toMatchObject({statusCode:400,code:"STORE_GOVERNANCE_REVISION_REQUIRED"});
    expect(transitionStore).not.toHaveBeenCalled();expect(updateStoreQualification).not.toHaveBeenCalled();
  });
  it("keeps import status and returns the exact caller-owned idempotency receipt",async()=>{
    const key="d8000000-0000-4000-8000-000000000008",executeProductImport=vi.fn(async(_principal: unknown,body: unknown,header:unknown)=>({ item:{body},key:String(header),replayed:false }));
    const service=new Proxy({ executeProductImport } as Record<string,unknown>,{ get(target,key) { return target[key as string] || vi.fn(); } }) as never;
    const sent: unknown[]=[],headers=new Map<string,string>();
    const route=createMerchantCatalogRoutes({ service,authenticate:async()=>({ id:"merchant" }),readJsonBody:async()=>({ items:[{ name:"A" }] }),send:(_res,status,payload)=>sent.push({ status,payload }) });
    const res={setHeader:(name:string,value:string)=>headers.set(name,value)} as never;
    await expect(route({ req:request("/api/products/import","POST",{ "idempotency-key":key }),res,url:new URL("http://test/api/products/import") })).resolves.toBe(true);
    expect(executeProductImport).toHaveBeenCalledWith({id:"merchant"},{items:[{name:"A"}]},key);expect(headers).toEqual(new Map([["X-Idempotency-Key",key],["X-Idempotency-Replayed","false"]]));expect(sent).toEqual([{ status:202,payload:{ body:{ items:[{ name:"A" }] } } }]);
  });

  it("forwards the caller key and returns a verifiable store governance receipt",async()=>{
    const key="d9000000-0000-4000-8000-000000000009",transitionStore=vi.fn(async(_principal:unknown,_id:string,_body:unknown,header:unknown)=>({ item:{ id:"store-1",status:"active" },key:String(header),replayed:false }));
    const service=new Proxy({ transitionStore } as Record<string,unknown>,{ get(target,name){return target[name as string]||vi.fn();} }) as never;
    const sent:unknown[]=[],headers=new Map<string,string>();
    const route=createMerchantCatalogRoutes({service,authenticate:async()=>({id:"reviewer"}),readJsonBody:async()=>({decision:"approve",idempotency_key:key,expected_revision:"a".repeat(64)}),send:(_res,status,payload)=>sent.push({status,payload})});
    const res={setHeader:(name:string,value:string)=>headers.set(name,value)} as never;
    await expect(route({req:request("/api/admin/store-applications/store-1","PATCH",{"idempotency-key":key}),res,url:new URL("http://test/api/admin/store-applications/store-1")})).resolves.toBe(true);
    expect(transitionStore).toHaveBeenCalledWith({id:"reviewer"},"store-1",{decision:"approve",idempotency_key:key,expected_revision:"a".repeat(64)},key);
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

  it("forwards catalog task and item continuation scopes",async()=>{
    const listCatalogTasks=vi.fn(async()=>({items:[],has_more:false,next_cursor:null})),listCatalogTaskItems=vi.fn(async()=>({items:[],has_more:false,next_cursor:null})),service=new Proxy({listCatalogTasks,listCatalogTaskItems} as Record<string,unknown>,{get(target,name){return target[name as string]||vi.fn();}}) as never,sent:unknown[]=[];
    const route=createMerchantCatalogRoutes({service,authenticate:async()=>({id:"merchant"}),readJsonBody:async()=>({}),send:(_res,status,payload)=>sent.push({status,payload})}),res={} as never;
    await route({req:request("/api/merchant/catalog-tasks","GET"),res,url:new URL("http://test/api/merchant/catalog-tasks?cursor=task-cursor&limit=13")});await route({req:request("/api/merchant/catalog-tasks/d8000000-0000-4000-8000-000000000008/items","GET"),res,url:new URL("http://test/api/merchant/catalog-tasks/d8000000-0000-4000-8000-000000000008/items?cursor=item-cursor&limit=17")});
    expect(listCatalogTasks).toHaveBeenCalledWith({id:"merchant"},"task-cursor","13");expect(listCatalogTaskItems).toHaveBeenCalledWith({id:"merchant"},"d8000000-0000-4000-8000-000000000008","item-cursor","17");expect(sent).toHaveLength(2);
  });
});
