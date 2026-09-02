import type { IncomingMessage,ServerResponse } from "node:http";
import { describe,expect,it,vi } from "vitest";

import { createAiGenerationRoutes } from "../../server/api/routes/ai-generation-routes.ts";

function request(method:string,key?:string):IncomingMessage{return{method,headers:key?{"idempotency-key":key}:{}} as IncomingMessage;}
function response():ServerResponse{return{setHeader:vi.fn()} as unknown as ServerResponse;}

describe("AI generation routes",()=>{
  it("keeps generation endpoints asynchronous and forwards idempotency headers",async()=>{
    const key="a1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),generate=vi.fn(async()=>({item:{generationId:key},replayed:false})),res=response();
    const route=createAiGenerationRoutes({service:{generate} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({title:"吊坠",idempotency_key:key}),send});
    const handled=await route({req:request("POST",key),res,url:new URL("http://test/api/ai/generations")});
    expect(handled).toBe(true);expect(generate).toHaveBeenCalledWith(principal,"product",{title:"吊坠",idempotency_key:key});expect(send).toHaveBeenCalledWith(res,202,{generationId:key});
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");
  });

  it("routes the design and display session lifecycle without exposing worker APIs",async()=>{
    const key="d2000000-0000-4000-8000-000000000002",principal={accountId:"buyer"},send=vi.fn(),service={
      createDesignSession:vi.fn(async()=>({sessionId:"design"})),
      queueDisplayAngle:vi.fn(async()=>({item:{sessionId:"display"},replayed:false})),
    };
    const route=createAiGenerationRoutes({service:service as never,authenticate:async()=>principal as never,readJsonBody:async()=>({idempotency_key:key}),send});
    await expect(route({req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/ai/design/sessions")})).resolves.toBe(true);
    await expect(route({req:request("POST",key),res:response(),url:new URL("http://test/api/ai/display/sessions/d1000000-0000-4000-8000-000000000001/angles/side")})).resolves.toBe(true);
    expect(service.createDesignSession).toHaveBeenCalledWith(principal,{idempotency_key:key});expect(service.queueDisplayAngle).toHaveBeenCalledWith(principal,"d1000000-0000-4000-8000-000000000001","side",{idempotency_key:key});
    await expect(route({req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/ai/worker/claim")})).resolves.toBe(false);
  });

  it("rejects missing or mismatched generation and display idempotency evidence before service work",async()=>{
    const queueDisplayAngle=vi.fn(),send=vi.fn(),key="d3000000-0000-4000-8000-000000000003",route=createAiGenerationRoutes({service:{queueDisplayAngle} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});
    await expect(route({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/display/sessions/d1000000-0000-4000-8000-000000000001/angles/front")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
    expect(queueDisplayAngle).not.toHaveBeenCalled();
    const generate=vi.fn(),generationRoute=createAiGenerationRoutes({service:{generate} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({title:"吊坠",idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});
    await expect(generationRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/generations")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
    expect(generate).not.toHaveBeenCalled();
  });

  it("fails closed before authentication or provider work when real-user traffic is disabled",async()=>{
    const authenticate=vi.fn(),generate=vi.fn(),send=vi.fn();
    const route=createAiGenerationRoutes({
      service:{generate} as never,
      realUserTrafficAllowed:false,
      authenticate,
      readJsonBody:async()=>({}),
      send,
    });
    const response={} as ServerResponse;
    await expect(route({req:request("POST"),res:response,url:new URL("http://test/api/ai/generations")})).resolves.toBe(true);
    expect(authenticate).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledWith(response,503,{
      code:"AI_REAL_USER_TRAFFIC_DISABLED",
      message:"真实用户 AI 流量尚未开放",
      retryable:false,
    });
  });
});
