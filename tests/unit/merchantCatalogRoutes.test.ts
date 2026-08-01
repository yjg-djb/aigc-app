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
});
