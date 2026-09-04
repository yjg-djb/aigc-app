import type { IncomingMessage,ServerResponse } from "node:http";
import { describe,expect,it,vi } from "vitest";

import { createAccountRoutes } from "../../server/api/routes/account-routes.ts";

function request(method: string,key?:string): IncomingMessage {
  return { method,headers:key?{"idempotency-key":key}:{} } as IncomingMessage;
}

function response(): ServerResponse { return { setHeader:vi.fn() } as unknown as ServerResponse; }

describe("account API routes",()=>{
  it("authenticates account reads and preserves endpoint statuses",async()=>{
    const principal={ accountId:"user-1" };
    const authenticate=vi.fn(async()=>principal);
    const send=vi.fn();
    const service={
      getCenter:vi.fn(async()=>({ profile:{} })),getPreferences:vi.fn(async()=>({})),
      updateProfile:vi.fn(async()=>({item:{},replayed:false})),updatePreferences:vi.fn(async()=>({item:{},replayed:false})),
      requestExport:vi.fn(async()=>({ id:"export" })),downloadExport:vi.fn(async()=>({ filename:"export.json" })),
      requestDeletion:vi.fn(async()=>({ id:"deletion" })),cancelDeletion:vi.fn(async()=>({ status:"cancelled" })),
    };
    const route=createAccountRoutes({ service,authenticate,readJsonBody:async()=>({ idempotency_key:"key" }),send });
    await expect(route({ req:request("GET"),res:{} as ServerResponse,url:new URL("http://test/api/account") })).resolves.toBe(true);
    await expect(route({ req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/account/exports") })).resolves.toBe(true);
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(call=>call[1])).toEqual([200,202]);
    expect(service.getCenter).toHaveBeenCalledWith(principal);
    expect(service.requestExport).toHaveBeenCalledWith(principal,{ idempotency_key:"key" });
  });

  it("requires matching account mutation keys and returns receipt headers",async()=>{
    const key="a1000000-0000-4000-8000-000000000001",principal={accountId:"user-1"},send=vi.fn(),updateProfile=vi.fn().mockResolvedValueOnce({item:{version:2},replayed:false}).mockResolvedValueOnce({item:{version:2},replayed:true}),res=response(),body={idempotency_key:key};
    const route=createAccountRoutes({service:{updateProfile} as never,authenticate:async()=>principal,readJsonBody:async()=>body,send});
    await expect(route({req:request("PATCH",key),res,url:new URL("http://test/api/account/profile")})).resolves.toBe(true);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(res,200,{version:2});
    const replayResponse=response();await expect(route({req:request("PATCH",key),res:replayResponse,url:new URL("http://test/api/account/profile")})).resolves.toBe(true);expect(replayResponse.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(send).toHaveBeenCalledWith(replayResponse,200,{version:2});
    await expect(route({req:request("PATCH","a2000000-0000-4000-8000-000000000002"),res:response(),url:new URL("http://test/api/account/profile")})).rejects.toMatchObject({code:"ACCOUNT_IDEMPOTENCY_KEY_MISMATCH",statusCode:400});expect(updateProfile).toHaveBeenCalledTimes(2);
  });
});
