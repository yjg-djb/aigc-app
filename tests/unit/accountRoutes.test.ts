import type { IncomingMessage,ServerResponse } from "node:http";
import { describe,expect,it,vi } from "vitest";

import { createAccountRoutes } from "../../server/api/routes/account-routes.ts";

function request(method: string): IncomingMessage {
  return { method,headers:{} } as IncomingMessage;
}

describe("account API routes",()=>{
  it("authenticates account reads and preserves endpoint statuses",async()=>{
    const principal={ accountId:"user-1" };
    const authenticate=vi.fn(async()=>principal);
    const send=vi.fn();
    const service={
      getCenter:vi.fn(async()=>({ profile:{} })),getPreferences:vi.fn(async()=>({})),
      updateProfile:vi.fn(async()=>({})),updatePreferences:vi.fn(async()=>({})),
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
});
