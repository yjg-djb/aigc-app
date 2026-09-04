import { beforeEach, describe, expect, it, vi } from "vitest";

const { ApiRequestError,apiRequest, apiRequestWithMetadata } = vi.hoisted(() => ({
  ApiRequestError:class ApiRequestError extends Error{status:number;code:string|null;traceId:string|null;constructor(message:string,status:number,code:string|null,traceId:string|null){super(message);this.status=status;this.code=code;this.traceId=traceId;}},
  apiRequest: vi.fn(),
  apiRequestWithMetadata: vi.fn(),
}));

vi.mock("../../src/app/services/httpClient", () => ({ ApiRequestError,apiRequest, apiRequestWithMetadata }));

import { analyzeDesignIntent, applyDesignCandidate, cancelDesignCandidate, cancelDisplayGenerationSession, cancelGeneration, createDesignSession, createDisplayGenerationSession, generateDesignCandidate, generateDesignStrategies, generateDisplayScene, generateProductDesign, guideProductDesign, queueDisplayGenerationAngle, recordRecentCreativeTemplate, resetDesignCandidate, retryDesignCandidate,shouldRetainGuideIntent } from "../../src/app/features/ai/api";

const key = "a1000000-0000-4000-8000-000000000001";
const job = {
  generationId:key,
  status:"completed" as const,
  mode:"live" as const,
  model:"image-v1",
  imageUrl:"https://assets.example.test/result.webp",
  retryable:false,
  createdAt:"2026-09-03T00:00:00.000Z",
  billing:{estimatedCredits:4,priceVersion:"2026-09-product-v1",failurePolicy:"provider_invoked" as const},
};
const productInput = {
  templateId:"template-1",title:"测试商品",productType:"戒指",source:"测试店铺",
  sourceImageUrl:"https://assets.example.test/source.webp",prompt:"做一个有纪念意义的设计",
  attributes:{material:"silver"},billingPriceVersion:"2026-09-product-v1",
};

describe("Web AI generation authority", () => {
  beforeEach(() => { apiRequest.mockReset();apiRequestWithMetadata.mockReset(); });

  it("retains only uncertain guide intents for safe exact replay",async()=>{expect(shouldRetainGuideIntent(new Error("network interrupted"))).toBe(true);expect(shouldRetainGuideIntent({code:"AI_GUIDE_OUTCOME_UNKNOWN"})).toBe(true);expect(shouldRetainGuideIntent({code:"AI_GUIDE_IN_PROGRESS"})).toBe(true);expect(shouldRetainGuideIntent({code:"AI_GUIDE_INPUT_INVALID"})).toBe(false);expect(shouldRetainGuideIntent({code:"AI_GUIDE_PREVIOUSLY_FAILED"})).toBe(false);await expect(guideProductDesign({...productInput,prompt:" ",history:[]},key)).rejects.toMatchObject({code:"AI_GUIDE_INPUT_INVALID"});expect(apiRequestWithMetadata).not.toHaveBeenCalled();});

  it("sends one caller-owned key in both bindings and completes only after the exact authoritative read", async () => {
    apiRequestWithMetadata.mockResolvedValue({data:job,requestId:"trace-ai-1",idempotencyKey:key,idempotencyReplayed:false});
    await expect(generateProductDesign(productInput,key)).resolves.toEqual({generationId:key,imageUrl:job.imageUrl,mode:"live",status:"completed"});
    expect(apiRequestWithMetadata).toHaveBeenCalledWith("/api/ai/orchestrate",{
      method:"POST",headers:{"Idempotency-Key":key},
      body:JSON.stringify({task:"product-generation",input:{...productInput,idempotency_key:key}}),
    });
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/generations/${key}`);
  });

  it("fails closed before an authority read when the mutation receipt is absent", async () => {
    apiRequestWithMetadata.mockResolvedValue({data:job,requestId:"trace-ai-missing",idempotencyKey:null,idempotencyReplayed:null});
    await expect(generateProductDesign(productInput,key)).rejects.toThrow("缺少可验证的幂等回执");
    expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("verifies template-usage event receipts through an exact account-owned read",async()=>{
    const input={templateKey:"template-one",templateTitle:"纪念模板",productType:"首饰",sourceType:"recommended",previewUrl:"https://assets.example.test/template.webp"},usage={...input,useCount:2,lastUsedAt:"2026-09-03T03:00:00.000Z"},authority={...usage,templateTitle:"更新模板",useCount:3,lastUsedAt:"2026-09-03T03:01:00.000Z"};apiRequestWithMetadata.mockResolvedValueOnce({data:usage,requestId:"trace-template-write",idempotencyKey:key,idempotencyReplayed:true}).mockResolvedValueOnce({data:authority,requestId:"trace-template-read",idempotencyKey:null,idempotencyReplayed:null});await expect(recordRecentCreativeTemplate(input,key)).resolves.toEqual(authority);expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/ai/templates/recent",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...input,idempotency_key:key})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,"/api/ai/templates/recent/template-one");
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:usage,requestId:"trace-template-missing",idempotencyKey:null,idempotencyReplayed:null});await expect(recordRecentCreativeTemplate(input,key)).rejects.toThrow("缺少可验证的幂等回执");expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("rejects a receipt target or immutable authority mismatch", async () => {
    apiRequestWithMetadata.mockResolvedValueOnce({data:{...job,generationId:"a1000000-0000-4000-8000-000000000002"},requestId:"trace-ai-target",idempotencyKey:key,idempotencyReplayed:true});
    await expect(generateProductDesign(productInput,key)).rejects.toThrow("回执未绑定当前生成意图");
    expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);

    apiRequestWithMetadata.mockResolvedValueOnce({data:job,requestId:"trace-ai-authority",idempotencyKey:key,idempotencyReplayed:true});
    apiRequestWithMetadata.mockResolvedValueOnce({data:{...job,model:"other-model"},requestId:"trace-ai-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(generateProductDesign(productInput,key)).rejects.toThrow("权威状态与写入回执不一致");
  });

  it("applies the same receipt and exact-read boundary to display generation", async () => {
    const sceneJob={...job,billing:{...job.billing,priceVersion:"2026-09-scene-v1"}};
    const input={title:"试穿",productType:"外套",sourceImageUrl:"https://assets.example.test/jacket.webp",prompt:"正面视图"};
    apiRequestWithMetadata.mockResolvedValueOnce({data:sceneJob,requestId:"trace-ai-scene",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:sceneJob,requestId:"trace-ai-scene-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(generateDisplayScene(input,key)).resolves.toMatchObject({generationId:key,mode:"live"});
    expect(apiRequestWithMetadata).toHaveBeenCalledWith("/api/ai/orchestrate",expect.objectContaining({
      headers:{"Idempotency-Key":key},body:JSON.stringify({task:"display-generation",input:{...input,idempotency_key:key}}),
    }));
  });

  it("rejects embedded generation media before every Web AI transport",async()=>{
    const embedded="data:image/png;base64,aW1hZ2U=";
    await expect(generateProductDesign({...productInput,referenceImage:embedded},key)).rejects.toMatchObject({code:"AI_EMBEDDED_MEDIA_FORBIDDEN",status:0,traceId:null});
    await expect(generateDisplayScene({title:"试穿",productType:"外套",sourceImageUrl:"blob:https://example.test/local-preview",prompt:"正面视图"},key)).rejects.toMatchObject({code:"AI_EMBEDDED_MEDIA_FORBIDDEN",status:0,traceId:null});
    await expect(createDisplayGenerationSession({workKey:"work-one",title:"三视图",productType:"外套",subjectKind:"person",scenePreset:"studio",generationInput:{title:"外套展示",productType:"外套",sourceImageUrl:"https://assets.example.test/jacket.webp",referenceImage:embedded,prompt:"正面视图"}},key)).rejects.toMatchObject({code:"AI_EMBEDDED_MEDIA_FORBIDDEN",status:0,traceId:null});
    expect(apiRequestWithMetadata).not.toHaveBeenCalled();
  });

  it("creates a display session with one caller-owned front intent and an exact authority read",async()=>{
    const sessionId="a9000000-0000-4000-8000-000000000009",input={workKey:"  work-one  ",title:"  三视图  ",productType:" 外套 ",subjectKind:"person" as const,scenePreset:" studio ",generationInput:{title:"  外套展示  ",productType:" 外套 ",sourceImageUrl:"https://assets.example.test/jacket.webp",prompt:" 正面视图 "}},normalized={workKey:"work-one",title:"三视图",productType:"外套",subjectKind:"person" as const,scenePreset:"studio",generationInput:{title:"外套展示",productType:"外套",sourceImageUrl:"https://assets.example.test/jacket.webp",prompt:"正面视图"}},front={...job,status:"queued" as const,imageUrl:null,billing:{...job.billing,priceVersion:"2026-09-scene-v1"}},session={sessionId,...normalized,status:"active" as const,generationIds:{front:key},angles:{front,side:null,back:null},version:1,createdAt:"2026-09-03T00:00:00.000Z",updatedAt:"2026-09-03T00:00:00.000Z",completedAt:null,expiresAt:"2026-09-04T00:00:00.000Z"};
    apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-display-create",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:{...session,angles:{...session.angles,front:{...front,status:"processing"}}},requestId:"trace-display-create-read",idempotencyKey:null,idempotencyReplayed:null});await expect(createDisplayGenerationSession(input,key)).resolves.toMatchObject({sessionId,version:1,generationIds:{front:key},angles:{front:{status:"processing"}}});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/ai/display/sessions",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...normalized,idempotency_key:key})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/display/sessions/${sessionId}`);
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-display-create-missing",idempotencyKey:null,idempotencyReplayed:null});await expect(createDisplayGenerationSession(input,key)).rejects.toThrow("缺少可验证的幂等回执");expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("queues a display angle with a replayable intent and accepts only the exact bound authority",async()=>{
    const sessionId="a9000000-0000-4000-8000-000000000009",sideKey="ac000000-0000-4000-8000-000000000012",front={...job,status:"completed" as const,billing:{...job.billing,priceVersion:"2026-09-scene-v1"}},side={...front,generationId:sideKey,status:"queued" as const,imageUrl:null},base={sessionId,workKey:"work-one",title:"三视图",productType:"外套",subjectKind:"person" as const,scenePreset:"studio",status:"active" as const,generationIds:{front:key,side:sideKey},generationInput:{title:"外套展示",productType:"外套",sourceImageUrl:"https://assets.example.test/jacket.webp",prompt:"正面视图"},version:2,createdAt:"2026-09-03T00:00:00.000Z",updatedAt:"2026-09-03T00:01:00.000Z",completedAt:null,expiresAt:"2026-09-04T00:00:00.000Z"},receipt={...base,angles:{front,side,back:null}},authority={...base,angles:{front,side:{...side,status:"processing" as const},back:null}};
    apiRequestWithMetadata.mockResolvedValueOnce({data:receipt,requestId:"trace-display-side",idempotencyKey:sideKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:authority,requestId:"trace-display-side-read",idempotencyKey:null,idempotencyReplayed:null});await expect(queueDisplayGenerationAngle(sessionId,"side",sideKey)).resolves.toMatchObject({sessionId,version:2,generationIds:{side:sideKey},angles:{side:{status:"processing"}}});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/display/sessions/${sessionId}/angles/side`,{method:"POST",headers:{"Idempotency-Key":sideKey},body:JSON.stringify({idempotency_key:sideKey})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/display/sessions/${sessionId}`);
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:{...receipt,generationIds:{...receipt.generationIds,side:key},angles:{...receipt.angles,side:front}},requestId:"trace-display-side-target",idempotencyKey:sideKey,idempotencyReplayed:true});await expect(queueDisplayGenerationAngle(sessionId,"side",sideKey)).rejects.toThrow("未绑定当前会话、角度和生成意图");expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("verifies display-session cancellation across every bound job and exact version",async()=>{
    const sessionId="a9000000-0000-4000-8000-000000000009",cancelKey="aa000000-0000-4000-8000-000000000010",cancellingJob={...job,status:"cancel_requested" as const,imageUrl:null},cancelledJob={...cancellingJob,status:"cancelled" as const},base={sessionId,workKey:"display-work",title:"展示",productType:"首饰",subjectKind:"person" as const,scenePreset:"studio",status:"cancelled" as const,generationIds:{front:key},generationInput:{title:"展示",productType:"首饰",prompt:"正面视图"},version:3,createdAt:"2026-09-03T00:00:00.000Z",updatedAt:"2026-09-03T00:01:00.000Z",completedAt:"2026-09-03T00:01:00.000Z",expiresAt:"2026-09-04T00:00:00.000Z"},receipt={...base,angles:{front:cancellingJob,side:null,back:null}},authority={...base,angles:{front:cancelledJob,side:null,back:null}};
    apiRequestWithMetadata.mockResolvedValueOnce({data:receipt,requestId:"trace-display-cancel",idempotencyKey:cancelKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:authority,requestId:"trace-display-cancel-read",idempotencyKey:null,idempotencyReplayed:null});await expect(cancelDisplayGenerationSession(sessionId,2,cancelKey)).resolves.toMatchObject({sessionId,version:3,status:"cancelled",angles:{front:{status:"cancelled"}}});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/display/sessions/${sessionId}/cancel`,{method:"POST",headers:{"Idempotency-Key":cancelKey},body:JSON.stringify({expected_version:2,idempotency_key:cancelKey})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/display/sessions/${sessionId}`);
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:receipt,requestId:"trace-display-cancel-missing",idempotencyKey:null,idempotencyReplayed:null});await expect(cancelDisplayGenerationSession(sessionId,2,cancelKey)).rejects.toThrow("缺少可验证的幂等回执");expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("verifies generation cancellation against the exact observed attempt and authoritative convergence",async()=>{
    const cancelKey="ab000000-0000-4000-8000-000000000011",receipt={...job,status:"cancel_requested" as const,imageUrl:null,attemptCount:1,cancelRequestedAt:"2026-09-03T04:00:00.000Z"},authority={...receipt,status:"cancelled" as const,completedAt:"2026-09-03T04:00:01.000Z"};apiRequestWithMetadata.mockResolvedValueOnce({data:receipt,requestId:"trace-generation-cancel",idempotencyKey:cancelKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:authority,requestId:"trace-generation-cancel-read",idempotencyKey:null,idempotencyReplayed:null});await expect(cancelGeneration(key,"processing",1,cancelKey)).resolves.toMatchObject({generationId:key,status:"cancelled",attemptCount:1});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/generations/${key}/cancel`,{method:"POST",headers:{"Idempotency-Key":cancelKey},body:JSON.stringify({expected_status:"processing",expected_attempt_count:1,idempotency_key:cancelKey})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/generations/${key}`);
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:receipt,requestId:"trace-generation-cancel-missing",idempotencyKey:null,idempotencyReplayed:null});await expect(cancelGeneration(key,"processing",1,cancelKey)).rejects.toThrow("缺少可验证的幂等回执");expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed generation fields without treating typed transport data as authority", async () => {
    apiRequestWithMetadata.mockResolvedValue({data:{...job,billing:null},requestId:"trace-ai-malformed",idempotencyKey:key,idempotencyReplayed:false});
    await expect(generateProductDesign(productInput,key)).rejects.toThrow("权威响应字段无效");
    expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("decodes the bounded guide contract instead of trusting typed transport data",async()=>{
    const guide={mode:"live",status:"ready_to_generate",reply:"我已理解。",nextQuestion:"",missingFields:[],brief:{theme:"远行",style:"克制",colors:["银色"],personalization:["日期"],useCase:"佩戴",constraints:["保留功能"],designElements:["比例"]},concepts:[{id:"direction-1",title:"结构表达",summary:"结构承载故事",keywords:["结构"],palette:["银色"],designMoves:["调整比例"],generationPrompt:"结构化提示"}],generationPrompt:"生成银色纪念吊坠",responseId:"provider-guide-1"},transport={...guide,ignored:"private"},normalized={templateId:productInput.templateId,title:productInput.title,productType:productInput.productType,source:productInput.source,prompt:productInput.prompt,attributes:{material:"silver"},history:[]};apiRequestWithMetadata.mockResolvedValueOnce({data:transport,requestId:"trace-guide",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:transport,requestId:"trace-guide-read",idempotencyKey:null,idempotencyReplayed:null});const decoded=await guideProductDesign({...productInput,history:[]},key);expect(decoded).toEqual(guide);expect(decoded).not.toHaveProperty("ignored");expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/ai/orchestrate",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({task:"guide",input:{...normalized,idempotency_key:key}})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/guides/${key}`);
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:guide,requestId:"trace-guide",idempotencyKey:key,idempotencyReplayed:true}).mockResolvedValueOnce({data:{...guide,concepts:[{...guide.concepts[0],palette:"silver"}]},requestId:"trace-guide-invalid",idempotencyKey:null,idempotencyReplayed:null});await expect(guideProductDesign({...productInput,history:[]},key)).rejects.toThrow("Trace ID：trace-guide-invalid");
  });

  it("creates a design session only through a verified receipt and exact authority read",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",input={template:{title:"  纪念吊坠  ",productType:" 首饰 ",prompt:" 银蓝材质 "},manufacturingProfile:{material:"silver"}},normalized={template:{title:"纪念吊坠",productType:"首饰",prompt:"银蓝材质"},manufacturingProfile:{material:"silver"}},session={sessionId,currentStage:"intent",status:"active",...normalized,intent:{},strategies:[],finalDesign:{},version:1,generationJob:null,createdAt:"2026-09-03T02:00:00.000Z",updatedAt:"2026-09-03T02:00:00.000Z",persistence:"database"};apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-design-create",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:session,requestId:"trace-design-create-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(createDesignSession(input,key)).resolves.toMatchObject({sessionId,version:1,status:"active",template:normalized.template});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,"/api/ai/design/sessions",{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({...normalized,idempotency_key:key})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/design/sessions/${sessionId}`);
    apiRequestWithMetadata.mockReset();apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-design-create-missing",idempotencyKey:null,idempotencyReplayed:null});await expect(createDesignSession(input,key)).rejects.toThrow("缺少可验证的幂等回执");expect(apiRequestWithMetadata).toHaveBeenCalledTimes(1);
  });

  it("verifies an atomic design-generation receipt against the exact session version and active job",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",expectedVersion=3,mutation={...job,sessionId,sessionVersion:4,strategy:{id:"direction-1"}},authority={sessionId,version:4,finalDesign:{status:"generating",activeGenerationId:key,pendingStrategyId:"direction-1"},generationJob:job};
    apiRequestWithMetadata.mockResolvedValueOnce({data:mutation,requestId:"trace-design-write",idempotencyKey:key,idempotencyReplayed:false}).mockResolvedValueOnce({data:authority,requestId:"trace-design-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(generateDesignCandidate(sessionId,{strategyId:"direction-1"},expectedVersion,key)).resolves.toMatchObject({generationId:key,status:"completed"});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/generate`,{method:"POST",headers:{"Idempotency-Key":key},body:JSON.stringify({strategyId:"direction-1",expected_version:3,idempotency_key:key})});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/design/sessions/${sessionId}`);
  });

  it("verifies an atomic design-intent receipt and the exact cleared authority projection",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",intentKey="a7000000-0000-4000-8000-000000000007",intent={prompt:"纪念远行",history:[{role:"user",content:"银蓝"}],updatedAt:"2026-09-03T01:00:00.000Z"},session={sessionId,version:2,status:"active",currentStage:"strategy_generation",intent,strategies:[],finalDesign:{},generationJob:null};apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-design-intent",idempotencyKey:intentKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:session,requestId:"trace-design-intent-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(analyzeDesignIntent(sessionId,{prompt:"纪念远行",history:[{role:"user",content:"银蓝"}]},1,intentKey)).resolves.toMatchObject({sessionId,version:2,intent});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/intent`,{method:"POST",headers:{"Idempotency-Key":intentKey},body:JSON.stringify({prompt:"纪念远行",history:[{role:"user",content:"银蓝"}],expected_version:1,idempotency_key:intentKey})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/design/sessions/${sessionId}`);
  });

  it("verifies an atomic design-strategies receipt and exact authority projection",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",strategyKey="a8000000-0000-4000-8000-000000000008",intent={prompt:"纪念远行",history:[],updatedAt:"2026-09-03T01:00:00.000Z"},strategies=[{id:"direction-1"},{id:"direction-2"},{id:"direction-3"}],session={sessionId,version:3,status:"active",currentStage:"strategy_generation",intent,strategies,finalDesign:{},generationJob:null};apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-design-strategies",idempotencyKey:strategyKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:session,requestId:"trace-design-strategies-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(generateDesignStrategies(sessionId,2,strategyKey)).resolves.toMatchObject({sessionId,version:3,strategies});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/strategies`,{method:"POST",headers:{"Idempotency-Key":strategyKey},body:JSON.stringify({expected_version:2,idempotency_key:strategyKey})});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/design/sessions/${sessionId}`);
  });

  it("verifies an atomic design retry against the exact session and bound job",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",retryKey="a3000000-0000-4000-8000-000000000003",expectedVersion=4,retryJob={...job,status:"queued" as const,imageUrl:null},mutation={...retryJob,sessionId,sessionVersion:5},authority={sessionId,version:5,finalDesign:{status:"generating",activeGenerationId:key},generationJob:retryJob};
    apiRequestWithMetadata.mockResolvedValueOnce({data:mutation,requestId:"trace-design-retry",idempotencyKey:retryKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:authority,requestId:"trace-design-retry-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(retryDesignCandidate(sessionId,key,job.billing.priceVersion,expectedVersion,retryKey)).resolves.toMatchObject({generationId:key,status:"queued"});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/retry`,{method:"POST",headers:{"Idempotency-Key":retryKey},body:JSON.stringify({generationId:key,billingPriceVersion:job.billing.priceVersion,expected_version:4,idempotency_key:retryKey})});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/design/sessions/${sessionId}`);
  });

  it("verifies an atomic design apply against the exact completed session and job",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",applyKey="a4000000-0000-4000-8000-000000000004",expectedVersion=5,finalDesign={status:"completed",generationId:key,appliedGenerationId:key,activeGenerationId:null,imageUrl:job.imageUrl},session={sessionId,version:6,status:"completed",currentStage:"completed",finalDesign,generationJob:job};
    apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-design-apply",idempotencyKey:applyKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:session,requestId:"trace-design-apply-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(applyDesignCandidate(sessionId,key,expectedVersion,applyKey)).resolves.toMatchObject({sessionId,version:6,status:"completed"});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/apply`,{method:"POST",headers:{"Idempotency-Key":applyKey},body:JSON.stringify({generationId:key,expected_version:5,idempotency_key:applyKey})});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(2,`/api/ai/design/sessions/${sessionId}`);
  });

  it("verifies an atomic design cancellation against the exact session and job",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",cancelKey="a5000000-0000-4000-8000-000000000005",expectedVersion=4,cancelledJob={...job,status:"cancelled" as const,imageUrl:null},session={sessionId,version:5,status:"active",currentStage:"visual_generation",finalDesign:{status:"cancelled",cancelledGenerationId:key,activeGenerationId:null},generationJob:cancelledJob};
    apiRequestWithMetadata.mockResolvedValueOnce({data:session,requestId:"trace-design-cancel",idempotencyKey:cancelKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:session,requestId:"trace-design-cancel-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(cancelDesignCandidate(sessionId,key,expectedVersion,cancelKey)).resolves.toMatchObject({sessionId,version:5});
    expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/cancel`,{method:"POST",headers:{"Idempotency-Key":cancelKey},body:JSON.stringify({generationId:key,expected_version:4,idempotency_key:cancelKey})});expect(apiRequestWithMetadata).toHaveBeenCalledTimes(2);
  });

  it("verifies an atomic design reset against its terminal target and exact authority read",async()=>{
    const sessionId="a2000000-0000-4000-8000-000000000002",resetKey="a6000000-0000-4000-8000-000000000006",expectedVersion=5,receipt={sessionId,version:6,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null,resetFromGenerationId:key,resetFromGenerationStatus:"cancelled"},authority={sessionId,version:6,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null};
    apiRequestWithMetadata.mockResolvedValueOnce({data:receipt,requestId:"trace-design-reset",idempotencyKey:resetKey,idempotencyReplayed:false}).mockResolvedValueOnce({data:authority,requestId:"trace-design-reset-read",idempotencyKey:null,idempotencyReplayed:null});
    await expect(resetDesignCandidate(sessionId,key,expectedVersion,resetKey)).resolves.toMatchObject({sessionId,version:6,status:"active",finalDesign:{},generationJob:null});expect(apiRequestWithMetadata).toHaveBeenNthCalledWith(1,`/api/ai/design/sessions/${sessionId}/reset`,{method:"POST",headers:{"Idempotency-Key":resetKey},body:JSON.stringify({generationId:key,expected_version:5,idempotency_key:resetKey})});expect(apiRequestWithMetadata).toHaveBeenCalledTimes(2);
  });
});
