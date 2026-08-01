import type { IncomingMessage,ServerResponse } from "node:http";
import { describe,expect,it,vi } from "vitest";

import { createAiGenerationRoutes } from "../../server/api/routes/ai-generation-routes.ts";

function request(method:string,key?:string):IncomingMessage{return{method,headers:key?{"idempotency-key":key}:{}} as IncomingMessage;}

describe("AI generation routes",()=>{
  it("keeps generation endpoints asynchronous and forwards idempotency headers",async()=>{
    const principal={accountId:"buyer"},send=vi.fn(),generate=vi.fn(async()=>({generationId:"job"}));
    const route=createAiGenerationRoutes({service:{generate} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({title:"吊坠"}),send});
    const handled=await route({req:request("POST","a1000000-0000-4000-8000-000000000001"),res:{} as ServerResponse,url:new URL("http://test/api/ai/generations")});
    expect(handled).toBe(true);expect(generate).toHaveBeenCalledWith(principal,"product",{title:"吊坠",idempotency_key:"a1000000-0000-4000-8000-000000000001"});expect(send).toHaveBeenCalledWith(expect.anything(),202,{generationId:"job"});
  });

  it("routes the design and display session lifecycle without exposing worker APIs",async()=>{
    const principal={accountId:"buyer"},send=vi.fn(),service={
      createDesignSession:vi.fn(async()=>({sessionId:"design"})),
      queueDisplayAngle:vi.fn(async()=>({sessionId:"display"})),
    };
    const route=createAiGenerationRoutes({service:service as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send});
    await expect(route({req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/ai/design/sessions")})).resolves.toBe(true);
    await expect(route({req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/ai/display/sessions/d1000000-0000-4000-8000-000000000001/angles/side")})).resolves.toBe(true);
    expect(service.createDesignSession).toHaveBeenCalledWith(principal,{});expect(service.queueDisplayAngle).toHaveBeenCalledWith(principal,"d1000000-0000-4000-8000-000000000001","side");
    await expect(route({req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/ai/worker/claim")})).resolves.toBe(false);
  });
});
