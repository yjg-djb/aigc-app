import type { IncomingMessage,ServerResponse } from "node:http";
import { describe,expect,it,vi } from "vitest";

import { createAiGenerationRoutes } from "../../server/api/routes/ai-generation-routes.ts";

function request(method:string,key?:string):IncomingMessage{return{method,headers:key?{"idempotency-key":key}:{}} as IncomingMessage;}
function response():ServerResponse{return{setHeader:vi.fn()} as unknown as ServerResponse;}

describe("AI generation routes",()=>{
  it("keeps generation endpoints asynchronous and forwards idempotency headers",async()=>{
    const key="a1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),generate=vi.fn().mockResolvedValueOnce({item:{generationId:key},replayed:false}).mockResolvedValueOnce({item:{generationId:key},replayed:true}),res=response();
    const route=createAiGenerationRoutes({service:{generate} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({title:"吊坠",idempotency_key:key}),send});
    const handled=await route({req:request("POST",key),res,url:new URL("http://test/api/ai/generations")});
    expect(handled).toBe(true);expect(generate).toHaveBeenCalledWith(principal,"product",{title:"吊坠",idempotency_key:key});expect(send).toHaveBeenCalledWith(res,202,{generationId:key});
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");
    const replayResponse=response();await expect(route({req:request("POST",key),res:replayResponse,url:new URL("http://test/api/ai/generations")})).resolves.toBe(true);expect(replayResponse.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(send).toHaveBeenCalledWith(replayResponse,200,{generationId:key});
  });

  it("requires a caller key for guide commands and exposes only the exact owned result",async()=>{const key="a1400000-0000-4000-8000-000000000001",principal={accountId:"buyer"},body={task:"guide",input:{templateId:"one",idempotency_key:key}},guide=vi.fn(async()=>({item:{status:"ready_to_generate"},replayed:false})),guideResult=vi.fn(async()=>({status:"ready_to_generate"})),send=vi.fn(),writeResponse=response(),route=createAiGenerationRoutes({service:{guide,guideResult} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(route({req:request("POST",key),res:writeResponse,url:new URL("http://test/api/ai/orchestrate")})).resolves.toBe(true);expect(guide).toHaveBeenCalledWith(principal,body.input);expect(writeResponse.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(send).toHaveBeenCalledWith(writeResponse,200,{status:"ready_to_generate"});const readResponse=response();await expect(route({req:request("GET"),res:readResponse,url:new URL(`http://test/api/ai/guides/${key}`)})).resolves.toBe(true);expect(guideResult).toHaveBeenCalledWith(principal,key);expect(send).toHaveBeenCalledWith(readResponse,200,{status:"ready_to_generate"});const mismatch=createAiGenerationRoutes({service:{guide} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(mismatch({req:request("POST","a1410000-0000-4000-8000-000000000001"),res:response(),url:new URL("http://test/api/ai/orchestrate")})).rejects.toMatchObject({code:"AI_IDEMPOTENCY_KEY_MISMATCH"});});

  it("requires a matching caller key for template usage and exposes one exact owned read",async()=>{
    const key="a1500000-0000-4000-8000-000000000001",principal={accountId:"buyer"},body={templateKey:"template/one",templateTitle:"纪念模板",productType:"首饰",sourceType:"recommended",idempotency_key:key},recordTemplate=vi.fn(async()=>({item:{templateKey:"template/one",useCount:1},replayed:false})),templateUsage=vi.fn(async()=>({templateKey:"template/one",useCount:1})),send=vi.fn(),res=response(),route=createAiGenerationRoutes({service:{recordTemplate,templateUsage} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL("http://test/api/ai/templates/recent")})).resolves.toBe(true);expect(recordTemplate).toHaveBeenCalledWith(principal,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(send).toHaveBeenCalledWith(res,200,{templateKey:"template/one",useCount:1});
    await expect(route({req:request("GET"),res:response(),url:new URL("http://test/api/ai/templates/recent/template%2Fone")})).resolves.toBe(true);expect(templateUsage).toHaveBeenCalledWith(principal,"template/one");
    const rejected=createAiGenerationRoutes({service:{recordTemplate} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(rejected({req:request("POST","a1600000-0000-4000-8000-000000000001"),res:response(),url:new URL("http://test/api/ai/templates/recent")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
  });

  it("routes the design and display session lifecycle without exposing worker APIs",async()=>{
    const key="d2000000-0000-4000-8000-000000000002",principal={accountId:"buyer"},send=vi.fn(),service={
      createDesignSession:vi.fn(async()=>({item:{sessionId:"design"},replayed:false})),
      queueDisplayAngle:vi.fn(async()=>({item:{sessionId:"display"},replayed:false})),
    },designResponse=response();
    const route=createAiGenerationRoutes({service:service as never,authenticate:async()=>principal as never,readJsonBody:async()=>({idempotency_key:key}),send});
    await expect(route({req:request("POST",key),res:designResponse,url:new URL("http://test/api/ai/design/sessions")})).resolves.toBe(true);
    await expect(route({req:request("POST",key),res:response(),url:new URL("http://test/api/ai/display/sessions/d1000000-0000-4000-8000-000000000001/angles/side")})).resolves.toBe(true);
    expect(service.createDesignSession).toHaveBeenCalledWith(principal,{idempotency_key:key});expect(service.queueDisplayAngle).toHaveBeenCalledWith(principal,"d1000000-0000-4000-8000-000000000001","side",{idempotency_key:key});
    expect(designResponse.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(designResponse.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(designResponse,201,{sessionId:"design"});
    await expect(route({req:request("POST"),res:{} as ServerResponse,url:new URL("http://test/api/ai/worker/claim")})).resolves.toBe(false);
    await expect(route({req:request("POST",key),res:response(),url:new URL("http://test/api/ai/generations/d1000000-0000-4000-8000-000000000001/retry")})).resolves.toBe(false);
  });

  it("publishes a verified receipt for atomic design generation admission",async()=>{
    const key="d5000000-0000-4000-8000-000000000005",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),generateDesign=vi.fn(async()=>({item:{generationId:key,sessionId,sessionVersion:4},replayed:true})),res=response(),body={strategyId:"direction-1",expected_version:3,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{generateDesign} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/generate`)})).resolves.toBe(true);
    expect(generateDesign).toHaveBeenCalledWith(principal,sessionId,body);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");
    expect(send).toHaveBeenCalledWith(res,200,{generationId:key,sessionId,sessionVersion:4});
  });

  it("publishes a verified receipt for an atomic design-intent update",async()=>{
    const key="d4000000-0000-4000-8000-000000000004",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),analyzeIntent=vi.fn(async()=>({item:{sessionId,version:2,intent:{prompt:"远行"}},replayed:false})),res=response(),body={prompt:"远行",expected_version:1,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{analyzeIntent} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/intent`)})).resolves.toBe(true);expect(analyzeIntent).toHaveBeenCalledWith(principal,sessionId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(res,200,{sessionId,version:2,intent:{prompt:"远行"}});
  });

  it("publishes a verified receipt for an atomic design-strategies update",async()=>{
    const key="d4500000-0000-4000-8000-000000000004",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),createStrategies=vi.fn(async()=>({item:{sessionId,version:3,strategies:[{id:"direction-1"}]},replayed:false})),res=response(),body={expected_version:2,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{createStrategies} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/strategies`)})).resolves.toBe(true);expect(createStrategies).toHaveBeenCalledWith(principal,sessionId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(res,200,{sessionId,version:3,strategies:[{id:"direction-1"}]});
  });

  it("publishes a verified receipt for an atomic design retry",async()=>{
    const key="d6000000-0000-4000-8000-000000000006",generationId="d5000000-0000-4000-8000-000000000005",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),retryDesign=vi.fn(async()=>({item:{generationId,sessionId,sessionVersion:5},replayed:false})),res=response(),body={generationId,billingPriceVersion:"2026-08-02-product-v1",expected_version:4,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{retryDesign} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/retry`)})).resolves.toBe(true);
    expect(retryDesign).toHaveBeenCalledWith(principal,sessionId,body);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");
    expect(send).toHaveBeenCalledWith(res,202,{generationId,sessionId,sessionVersion:5});
  });

  it("publishes a verified receipt for an atomic design apply",async()=>{
    const key="d7000000-0000-4000-8000-000000000007",generationId="d5000000-0000-4000-8000-000000000005",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),applyDesign=vi.fn(async()=>({item:{sessionId,version:6,status:"completed"},replayed:true})),res=response(),body={generationId,expected_version:5,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{applyDesign} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/apply`)})).resolves.toBe(true);
    expect(applyDesign).toHaveBeenCalledWith(principal,sessionId,body);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);
    expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");
    expect(send).toHaveBeenCalledWith(res,200,{sessionId,version:6,status:"completed"});
  });

  it("publishes a verified receipt for an atomic design cancellation",async()=>{
    const key="d8000000-0000-4000-8000-000000000008",generationId="d5000000-0000-4000-8000-000000000005",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),cancelDesign=vi.fn(async()=>({item:{sessionId,version:5,finalDesign:{status:"cancelled"}},replayed:false})),res=response(),body={generationId,expected_version:4,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{cancelDesign} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/cancel`)})).resolves.toBe(true);
    expect(cancelDesign).toHaveBeenCalledWith(principal,sessionId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(res,200,{sessionId,version:5,finalDesign:{status:"cancelled"}});
  });

  it("publishes a verified receipt for atomic display-session cancellation",async()=>{
    const key="d8500000-0000-4000-8000-000000000008",sessionId="d1500000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),cancelDisplaySession=vi.fn(async()=>({item:{sessionId,version:3,status:"cancelled"},replayed:true})),res=response(),body={expected_version:2,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{cancelDisplaySession} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/display/sessions/${sessionId}/cancel`)})).resolves.toBe(true);
    expect(cancelDisplaySession).toHaveBeenCalledWith(principal,sessionId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(send).toHaveBeenCalledWith(res,200,{sessionId,version:3,status:"cancelled"});
  });

  it("publishes a verified receipt for exact generation-attempt cancellation",async()=>{
    const key="d8600000-0000-4000-8000-000000000008",generationId="d5600000-0000-4000-8000-000000000005",principal={accountId:"buyer"},send=vi.fn(),cancelGeneration=vi.fn(async()=>({item:{generationId,status:"cancel_requested",attemptCount:1},replayed:false})),res=response(),body={expected_status:"processing",expected_attempt_count:1,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{cancelGeneration} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/generations/${generationId}/cancel`)})).resolves.toBe(true);expect(cancelGeneration).toHaveBeenCalledWith(principal,generationId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(res,200,{generationId,status:"cancel_requested",attemptCount:1});
  });

  it("requires exact operator evidence and exposes an authoritative manual-task read",async()=>{
    const key="d8700000-0000-4000-8000-000000000008",taskId="d5700000-0000-4000-8000-000000000005",principal={accountId:"admin"},send=vi.fn(),manualTask=vi.fn(async()=>({id:taskId,status:"in_progress",version:2})),operateManualTask=vi.fn(async()=>({item:{id:taskId,status:"in_progress",version:2},replayed:false})),body={action:"claim",reason:"安排安全专员复核",expected_status:"open",expected_version:1,idempotency_key:key},res=response(),route=createAiGenerationRoutes({service:{manualTask,operateManualTask} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("GET"),res:response(),url:new URL(`http://test/api/admin/operations/ai/tasks/${taskId}`)})).resolves.toBe(true);expect(manualTask).toHaveBeenCalledWith(principal,taskId);
    await expect(route({req:request("PATCH",key),res,url:new URL(`http://test/api/admin/operations/ai/tasks/${taskId}`)})).resolves.toBe(true);expect(operateManualTask).toHaveBeenCalledWith(principal,taskId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","false");expect(send).toHaveBeenCalledWith(res,200,{id:taskId,status:"in_progress",version:2});
    const mismatch=createAiGenerationRoutes({service:{operateManualTask} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});await expect(mismatch({req:request("PATCH","d8800000-0000-4000-8000-000000000008"),res:response(),url:new URL(`http://test/api/admin/operations/ai/tasks/${taskId}`)})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
  });

  it("routes the bounded filtered manual-task queue separately from dashboard totals",async()=>{const principal={accountId:"admin"},manualTasks=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),send=vi.fn(),res=response(),route=createAiGenerationRoutes({service:{manualTasks} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send});await expect(route({req:request("GET"),res,url:new URL("http://test/api/admin/operations/ai/tasks?status=open&task_type=guide_outcome_unknown&cursor=next&limit=25")})).resolves.toBe(true);expect(manualTasks).toHaveBeenCalledWith(principal,{status:"open",taskType:"guide_outcome_unknown",cursor:"next",limit:"25"});expect(send).toHaveBeenCalledWith(res,200,{items:[],next_cursor:null,has_more:false});});

  it("routes bounded manual-task event history independently from exact detail",async()=>{const taskId="d5700000-0000-4000-8000-000000000005",principal={accountId:"admin"},manualTaskEvents=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),send=vi.fn(),res=response(),route=createAiGenerationRoutes({service:{manualTaskEvents} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send});await expect(route({req:request("GET"),res,url:new URL(`http://test/api/admin/operations/ai/tasks/${taskId}/events?cursor=next&limit=25`)})).resolves.toBe(true);expect(manualTaskEvents).toHaveBeenCalledWith(principal,taskId,{cursor:"next",limit:"25"});expect(send).toHaveBeenCalledWith(res,200,{items:[],next_cursor:null,has_more:false});});

  it("routes the complete worker roster and exact current worker separately from dashboard",async()=>{const principal={accountId:"admin"},workers=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),worker=vi.fn(async()=>({workerId:"worker:release-001",status:"healthy"})),send=vi.fn(),route=createAiGenerationRoutes({service:{workers,worker} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send});const pageResponse=response(),exactResponse=response();await expect(route({req:request("GET"),res:pageResponse,url:new URL("http://test/api/admin/operations/ai/workers?cursor=next&limit=25")})).resolves.toBe(true);expect(workers).toHaveBeenCalledWith(principal,{cursor:"next",limit:"25"});expect(send).toHaveBeenCalledWith(pageResponse,200,{items:[],next_cursor:null,has_more:false});await expect(route({req:request("GET"),res:exactResponse,url:new URL("http://test/api/admin/operations/ai/workers/worker%3Arelease-001")})).resolves.toBe(true);expect(worker).toHaveBeenCalledWith(principal,"worker:release-001");expect(send).toHaveBeenCalledWith(exactResponse,200,{workerId:"worker:release-001",status:"healthy"});});

  it("routes the filtered generation operations queue and exact redacted authority",async()=>{const generationId="d1000000-0000-4000-8000-000000000001",principal={accountId:"admin"},adminGenerations=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),adminGeneration=vi.fn(async()=>({generationId,status:"failed"})),send=vi.fn(),route=createAiGenerationRoutes({service:{adminGenerations,adminGeneration} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send});const pageResponse=response(),exactResponse=response();await expect(route({req:request("GET"),res:pageResponse,url:new URL("http://test/api/admin/operations/ai/generations?status=failed&cursor=next&limit=25")})).resolves.toBe(true);expect(adminGenerations).toHaveBeenCalledWith(principal,{status:"failed",cursor:"next",limit:"25"});expect(send).toHaveBeenCalledWith(pageResponse,200,{items:[],next_cursor:null,has_more:false});await expect(route({req:request("GET"),res:exactResponse,url:new URL(`http://test/api/admin/operations/ai/generations/${generationId}`)})).resolves.toBe(true);expect(adminGeneration).toHaveBeenCalledWith(principal,generationId);expect(send).toHaveBeenCalledWith(exactResponse,200,{generationId,status:"failed"});});

  it("routes the guide operations queue and exact account-bound authority",async()=>{const userId="a1000000-0000-4000-8000-000000000001",key="a3930000-0000-4000-8000-000000000003",principal={accountId:"admin"},adminGuides=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),adminGuide=vi.fn(async()=>({userRef:userId,idempotencyKey:key,status:"outcome_unknown"})),send=vi.fn(),route=createAiGenerationRoutes({service:{adminGuides,adminGuide} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send}),pageResponse=response(),exactResponse=response();await expect(route({req:request("GET"),res:pageResponse,url:new URL("http://test/api/admin/operations/ai/guides?status=outcome_unknown&cursor=next&limit=25")})).resolves.toBe(true);expect(adminGuides).toHaveBeenCalledWith(principal,{status:"outcome_unknown",cursor:"next",limit:"25"});await expect(route({req:request("GET"),res:exactResponse,url:new URL(`http://test/api/admin/operations/ai/guides/${userId}/${key}`)})).resolves.toBe(true);expect(adminGuide).toHaveBeenCalledWith(principal,userId,key);expect(send).toHaveBeenCalledWith(exactResponse,200,{userRef:userId,idempotencyKey:key,status:"outcome_unknown"});});

  it("routes one generation's typed evidence independently from exact authority",async()=>{const generationId="d1000000-0000-4000-8000-000000000001",principal={accountId:"admin"},adminGenerationEvidence=vi.fn(async()=>({items:[],next_cursor:null,has_more:false})),send=vi.fn(),res=response(),route=createAiGenerationRoutes({service:{adminGenerationEvidence} as never,authenticate:async()=>principal as never,readJsonBody:async()=>({}),send});await expect(route({req:request("GET"),res,url:new URL(`http://test/api/admin/operations/ai/generations/${generationId}/evidence?kind=attempt&cursor=next&limit=25`)})).resolves.toBe(true);expect(adminGenerationEvidence).toHaveBeenCalledWith(principal,generationId,{kind:"attempt",cursor:"next",limit:"25"});expect(send).toHaveBeenCalledWith(res,200,{items:[],next_cursor:null,has_more:false});});

  it("publishes a verified receipt for an atomic design reset",async()=>{
    const key="d9000000-0000-4000-8000-000000000009",generationId="d5000000-0000-4000-8000-000000000005",sessionId="d1000000-0000-4000-8000-000000000001",principal={accountId:"buyer"},send=vi.fn(),resetDesign=vi.fn(async()=>({item:{sessionId,version:6,status:"active",finalDesign:{}},replayed:true})),res=response(),body={generationId,expected_version:5,idempotency_key:key};
    const route=createAiGenerationRoutes({service:{resetDesign} as never,authenticate:async()=>principal as never,readJsonBody:async()=>body,send});
    await expect(route({req:request("POST",key),res,url:new URL(`http://test/api/ai/design/sessions/${sessionId}/reset`)})).resolves.toBe(true);
    expect(resetDesign).toHaveBeenCalledWith(principal,sessionId,body);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Key",key);expect(res.setHeader).toHaveBeenCalledWith("X-Idempotency-Replayed","true");expect(send).toHaveBeenCalledWith(res,200,{sessionId,version:6,status:"active",finalDesign:{}});
  });

  it("rejects missing or mismatched generation and display idempotency evidence before service work",async()=>{
    const queueDisplayAngle=vi.fn(),send=vi.fn(),key="d3000000-0000-4000-8000-000000000003",route=createAiGenerationRoutes({service:{queueDisplayAngle} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});
    await expect(route({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/display/sessions/d1000000-0000-4000-8000-000000000001/angles/front")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
    expect(queueDisplayAngle).not.toHaveBeenCalled();
    const cancelDisplaySession=vi.fn(),cancelRoute=createAiGenerationRoutes({service:{cancelDisplaySession} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({expected_version:2,idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});
    await expect(cancelRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/display/sessions/d1000000-0000-4000-8000-000000000001/cancel")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});expect(cancelDisplaySession).not.toHaveBeenCalled();
    const cancelGeneration=vi.fn(),generationCancelRoute=createAiGenerationRoutes({service:{cancelGeneration} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({expected_status:"queued",expected_attempt_count:0,idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});await expect(generationCancelRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/generations/d1000000-0000-4000-8000-000000000001/cancel")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});expect(cancelGeneration).not.toHaveBeenCalled();
    const generate=vi.fn(),generationRoute=createAiGenerationRoutes({service:{generate} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({title:"吊坠",idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});
    await expect(generationRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/generations")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
    expect(generate).not.toHaveBeenCalled();
    const generateDesign=vi.fn(),designRoute=createAiGenerationRoutes({service:{generateDesign} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({strategyId:"direction-1",expected_version:3,idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});
    await expect(designRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/design/sessions/d1000000-0000-4000-8000-000000000001/generate")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});
    expect(generateDesign).not.toHaveBeenCalled();
    const analyzeIntent=vi.fn(),intentRoute=createAiGenerationRoutes({service:{analyzeIntent} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({prompt:"远行",expected_version:1,idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});await expect(intentRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/design/sessions/d1000000-0000-4000-8000-000000000001/intent")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});expect(analyzeIntent).not.toHaveBeenCalled();
    const createStrategies=vi.fn(),strategiesRoute=createAiGenerationRoutes({service:{createStrategies} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({expected_version:2,idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});await expect(strategiesRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/design/sessions/d1000000-0000-4000-8000-000000000001/strategies")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});expect(createStrategies).not.toHaveBeenCalled();
    const createDesignSession=vi.fn(),createRoute=createAiGenerationRoutes({service:{createDesignSession} as never,authenticate:async()=>({accountId:"buyer"}) as never,readJsonBody:async()=>({template:{},idempotency_key:"d4000000-0000-4000-8000-000000000004"}),send});await expect(createRoute({req:request("POST",key),res:{} as ServerResponse,url:new URL("http://test/api/ai/design/sessions")})).rejects.toMatchObject({statusCode:400,code:"AI_IDEMPOTENCY_KEY_MISMATCH"});expect(createDesignSession).not.toHaveBeenCalled();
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
