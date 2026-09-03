import { describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AiProviderEngine } from "../../server/context/ai-generation.ts";
import { createAiGenerationService } from "../../server/orchestration/ai-generation-service.ts";
import { createMemoryAiGenerationRepository } from "../../server/storage/memory/ai-generation-repository.ts";

const buyerA:IdentityPrincipal={accountId:"a1000000-0000-4000-8000-000000000001",subject:"buyer-a",issuer:"https://identity.test",email:"a@example.test",displayName:"买家 A",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};
const buyerB:IdentityPrincipal={...buyerA,accountId:"a2000000-0000-4000-8000-000000000002",subject:"buyer-b",email:"b@example.test",displayName:"买家 B"};
const admin:IdentityPrincipal={...buyerA,accountId:"a3000000-0000-4000-8000-000000000003",subject:"admin",email:"admin@example.test",displayName:"管理员",role:"admin",assuranceLevel:"aal2"};
const input={title:"纪念吊坠",productType:"首饰",prompt:"保留吊坠结构，使用银色和蓝色材质细节",referenceImage:"data:image/png;base64,aW1hZ2U="};

function engine(generate:AiProviderEngine["generate"]):AiProviderEngine{return{configured:true,provider:"test",model:"test-image-v1",generate,guide:async()=>({mode:"test",status:"ready_to_generate"})};}
const successEngine=engine(async(_input,_kind,_userId,generationId)=>({imageUrl:`https://assets.test/${generationId}.webp`,storagePath:`private/${generationId}.webp`,provider:"test",model:"test-image-v1",mode:"live",providerRequestId:`request-${generationId}`}));

describe("AI generation service",()=>{
  it("reserves credits idempotently and isolates jobs by account",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine),key="a4000000-0000-4000-8000-000000000004";
    const createdMutation=await service.generate(buyerA,"product",{...input,idempotency_key:key}),created=createdMutation.item;
    const replay=await service.generate(buyerA,"product",{...input,idempotency_key:key});
    expect(createdMutation.replayed).toBe(false);expect(replay).toMatchObject({replayed:true,item:{generationId:created.generationId}});
    await expect(service.generate(buyerA,"product",{...input,prompt:"不同请求",idempotency_key:key})).rejects.toMatchObject({statusCode:409,code:"AI_GENERATION_IDEMPOTENCY_CONFLICT"});
    await expect(service.generation(buyerB,String(created.generationId))).rejects.toMatchObject({statusCode:404,code:"AI_GENERATION_NOT_FOUND"});
    await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:96,reservedCredits:4,activeCount:1});
  });

  it("counts one template event per admitted generation or caller-owned explicit intent",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine),generationKey="a4100000-0000-4000-8000-000000000004",template={templateId:"template-one",templateTitle:"纪念模板",productType:"首饰",sourceType:"recommended",previewUrl:"https://assets.test/template.webp"},explicitKey="a4200000-0000-4000-8000-000000000004",explicit={...template,idempotency_key:explicitKey};
    await service.generate(buyerA,"product",{...input,...template,idempotency_key:generationKey});await service.generate(buyerA,"product",{...input,...template,idempotency_key:generationKey});await expect(service.templateUsage(buyerA,"template-one")).resolves.toMatchObject({useCount:1,templateTitle:"纪念模板"});
    await expect(service.recordTemplate(buyerA,explicit)).resolves.toMatchObject({replayed:false,item:{templateKey:"template-one",useCount:2}});await expect(service.recordTemplate(buyerA,explicit)).resolves.toMatchObject({replayed:true,item:{useCount:2}});await expect(service.recordTemplate(buyerA,{...explicit,templateTitle:"另一个模板"})).rejects.toMatchObject({statusCode:409,code:"AI_TEMPLATE_USAGE_IDEMPOTENCY_CONFLICT"});
    await expect(service.recordTemplate(buyerB,explicit)).resolves.toMatchObject({replayed:false,item:{useCount:1}});await expect(service.templateUsage(buyerB,"template-one")).resolves.toMatchObject({useCount:1});await expect(service.templateUsage(buyerA,"missing-template")).rejects.toMatchObject({statusCode:404,code:"AI_TEMPLATE_USAGE_NOT_FOUND"});await expect(service.recordTemplate(buyerA,{...explicit,idempotency_key:"a4300000-0000-4000-8000-000000000004",previewUrl:"data:image/png;base64,aW1hZ2U="})).rejects.toMatchObject({statusCode:400,code:"AI_TEMPLATE_PREVIEW_INVALID"});
  });

  it("claims one queued job and settles the reservation exactly once",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine);
    const created=(await service.generate(buyerA,"product",{...input,idempotency_key:"a5000000-0000-4000-8000-000000000005"})).item;
    await expect(service.processNext("worker-a",90)).resolves.toMatchObject({id:created.generationId,status:"completed",provider_invoked:true});
    await expect(service.processNext("worker-b",90)).resolves.toBeNull();
    await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:96,reservedCredits:0,lifetimeChargedCredits:4,activeCount:0});
  });

  it("records provider failures, permits bounded retry and keeps operator evidence",async()=>{
    const failing=engine(async()=>{throw Object.assign(new Error("provider unavailable"),{statusCode:503,code:"UPSTREAM_UNAVAILABLE"});});
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),failing);
    const created=(await service.generate(buyerA,"scene",{...input,idempotency_key:"a6000000-0000-4000-8000-000000000006"})).item;
    await expect(service.processNext("worker-fail",90)).rejects.toThrow("provider unavailable");
    await expect(service.generation(buyerA,String(created.generationId))).resolves.toMatchObject({status:"failed",retryable:true,attemptCount:1});
    const operations=await service.operations(admin);expect(operations).toMatchObject({manual:{open:1},reliability:{failed24h:1}});
    const retried=await service.retryGeneration(buyerA,String(created.generationId),{billingPriceVersion:"2026-08-02-scene-v1"});expect(retried).toMatchObject({status:"queued"});
    await expect(service.cancelGeneration(buyerA,String(created.generationId),{expected_status:"queued",expected_attempt_count:retried.attemptCount,idempotency_key:"a6100000-0000-4000-8000-000000000006"})).resolves.toMatchObject({replayed:false,item:{status:"cancelled"}});
  });

  it("cancels an exact generation attempt once and safely replays through worker convergence",async()=>{
    const repository=createMemoryAiGenerationRepository(),service=createAiGenerationService(repository,successEngine),generationId="a6200000-0000-4000-8000-000000000006",created=(await service.generate(buyerA,"product",{...input,idempotency_key:generationId})).item,keys=["a6300000-0000-4000-8000-000000000006","a6400000-0000-4000-8000-000000000006"],body=(key:string,attempt=0)=>({expected_status:"queued",expected_attempt_count:attempt,idempotency_key:key}),results=await Promise.allSettled(keys.map(key=>service.cancelGeneration(buyerA,String(created.generationId),body(key)))),winnerIndex=results.findIndex(result=>result.status==="fulfilled"),winner=keys[winnerIndex]!;
    expect(results.filter(result=>result.status==="fulfilled")).toHaveLength(1);expect(results.filter(result=>result.status==="rejected")).toHaveLength(1);await expect(service.cancelGeneration(buyerA,generationId,body(winner))).resolves.toMatchObject({replayed:true,item:{status:"cancelled",attemptCount:0}});await expect(service.cancelGeneration(buyerA,generationId,body(winner,1))).rejects.toMatchObject({statusCode:409,code:"AI_GENERATION_CANCEL_IDEMPOTENCY_CONFLICT"});await expect(service.cancelGeneration(buyerB,generationId,body(winner))).rejects.toMatchObject({statusCode:404,code:"AI_GENERATION_NOT_FOUND"});await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:100,reservedCredits:0,activeCount:0});
    const processingId="a6500000-0000-4000-8000-000000000006",processingKey="a6600000-0000-4000-8000-000000000006";await service.generate(buyerA,"scene",{...input,idempotency_key:processingId});const claimed=await repository.claimNext("generation-cancel-worker",90);expect(claimed).toMatchObject({id:processingId,status:"processing",attempt_count:1});const processingBody={expected_status:"processing",expected_attempt_count:1,idempotency_key:processingKey};await expect(service.cancelGeneration(buyerA,processingId,processingBody)).resolves.toMatchObject({replayed:false,item:{status:"cancel_requested",attemptCount:1}});await repository.complete(processingId,buyerA.accountId,{imageUrl:"https://assets.test/cancelled.webp",provider:"test",model:"test-image-v1",mode:"live"});await expect(service.cancelGeneration(buyerA,processingId,processingBody)).resolves.toMatchObject({replayed:true,item:{status:"cancelled",attemptCount:1}});await expect(service.budget(buyerA,"scene")).resolves.toMatchObject({availableCredits:100,reservedCredits:0,activeCount:0});
  });

  it("creates one account-scoped design session for one caller-owned intent",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine),key="f0000000-0000-4000-8000-000000000001",body={template:{title:"  纪念吊坠  ",productType:" 首饰 ",prompt:" 银蓝材质 "},manufacturingProfile:{material:"silver"},idempotency_key:key},created=await service.createDesignSession(buyerA,body);
    expect(created).toMatchObject({replayed:false,item:{version:1,status:"active",currentStage:"intent",template:{title:"纪念吊坠",productType:"首饰",prompt:"银蓝材质"},manufacturingProfile:{material:"silver"},intent:{},strategies:[],finalDesign:{},generationJob:null}});
    await expect(service.createDesignSession(buyerA,body)).resolves.toMatchObject({replayed:true,item:{sessionId:(created.item as Record<string,unknown>).sessionId}});
    await expect(service.createDesignSession(buyerA,{...body,template:{...body.template,title:"冲突标题"}})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_SESSION_CREATE_IDEMPOTENCY_CONFLICT"});
    await expect(service.createDesignSession(buyerB,body)).resolves.toMatchObject({replayed:false,item:{version:1}});
    await expect(service.createDesignSession(buyerA,{template:{title:" ",productType:"首饰"},idempotency_key:"f0000000-0000-4000-8000-000000000002"})).rejects.toMatchObject({statusCode:400,code:"AI_INPUT_INVALID"});
    await expect(service.createDesignSession(buyerA,{template:{title:"吊坠",productType:"首饰",image:"data:image/png;base64,aW1hZ2U="},idempotency_key:"f0000000-0000-4000-8000-000000000003"})).rejects.toMatchObject({statusCode:400,code:"AI_EMBEDDED_MEDIA_FORBIDDEN"});
  });

  it("persists design and three-view display sessions",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine);
    const design=(await service.createDesignSession(buyerA,{template:{title:"纪念吊坠",productType:"首饰",prompt:"银蓝材质"},idempotency_key:"f1000000-0000-4000-8000-000000000001"})).item as Record<string,unknown>;
    await service.analyzeIntent(buyerA,String(design.sessionId),{prompt:"纪念一次旅行",expected_version:1,idempotency_key:"b4000000-0000-4000-8000-000000000001"});
    const strategies=(await service.createStrategies(buyerA,String(design.sessionId),{expected_version:2,idempotency_key:"c1000000-0000-4000-8000-000000000001"})).item as Record<string,unknown>;expect(strategies.strategies).toHaveLength(3);
    const designKey="a7000000-0000-4000-8000-000000000007",expectedVersion=Number(strategies.version),generatedMutation=await service.generateDesign(buyerA,String(design.sessionId),{strategyId:"direction-1",expected_version:expectedVersion,idempotency_key:designKey}) as {item:Record<string,unknown>;replayed:boolean},generated=generatedMutation.item;
    expect(generatedMutation.replayed).toBe(false);
    await expect(service.generateDesign(buyerA,String(design.sessionId),{strategyId:"direction-1",expected_version:expectedVersion,idempotency_key:designKey})).resolves.toMatchObject({replayed:true,item:{generationId:designKey,sessionVersion:expectedVersion+1}});
    await expect(service.generateDesign(buyerA,String(design.sessionId),{strategyId:"direction-2",expected_version:expectedVersion,idempotency_key:designKey})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_GENERATION_IDEMPOTENCY_CONFLICT"});
    await service.processNext("worker-design",90);
    const unrelatedKey="a8000000-0000-4000-8000-000000000008";await service.generate(buyerA,"product",{...input,idempotency_key:unrelatedKey});await service.processNext("worker-unrelated",90);
    const ready=await service.designSession(buyerA,String(design.sessionId)) as Record<string,unknown>,applyVersion=Number(ready.version),applyKey="a9000000-0000-4000-8000-000000000009",applyBody={generationId:generated.generationId,expected_version:applyVersion,idempotency_key:applyKey};
    await expect(service.applyDesign(buyerA,String(design.sessionId),{...applyBody,generationId:unrelatedKey,idempotency_key:"a9000000-0000-4000-8000-000000000019"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_APPLY_TARGET_CONFLICT"});
    await expect(service.applyDesign(buyerA,String(design.sessionId),applyBody)).resolves.toMatchObject({replayed:false,item:{status:"completed",version:applyVersion+1,finalDesign:{appliedGenerationId:designKey}}});
    await expect(service.applyDesign(buyerA,String(design.sessionId),applyBody)).resolves.toMatchObject({replayed:true,item:{status:"completed",version:applyVersion+1}});
    await expect(service.applyDesign(buyerA,String(design.sessionId),{...applyBody,generationId:unrelatedKey})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_APPLY_IDEMPOTENCY_CONFLICT"});

    const displayKey="aa000000-0000-4000-8000-000000000010",sideKey="aa000000-0000-4000-8000-000000000011",backKey="aa000000-0000-4000-8000-000000000012";
    const displayInput={workKey:"work-a",title:"纪念吊坠",productType:"首饰",subjectKind:"person",scenePreset:"studio",generationInput:input,idempotency_key:displayKey};
    const displayMutation=await service.createDisplaySession(buyerA,displayInput) as {item:Record<string,unknown>;replayed:boolean},display=displayMutation.item;
    expect(displayMutation.replayed).toBe(false);
    await expect(service.createDisplaySession(buyerA,displayInput)).resolves.toMatchObject({replayed:true,item:{sessionId:display.sessionId,generationIds:{front:displayKey}}});
    await expect(service.createDisplaySession(buyerA,{...displayInput,title:"冲突展示"})).rejects.toMatchObject({statusCode:409,code:"AI_DISPLAY_IDEMPOTENCY_CONFLICT"});
    await service.processNext("worker-front",90);
    await service.queueDisplayAngle(buyerA,String(display.sessionId),"side",{idempotency_key:sideKey});
    await expect(service.queueDisplayAngle(buyerA,String(display.sessionId),"side",{idempotency_key:sideKey})).resolves.toMatchObject({replayed:true,item:{generationIds:{side:sideKey}}});
    await expect(service.queueDisplayAngle(buyerA,String(display.sessionId),"back",{idempotency_key:sideKey})).rejects.toMatchObject({statusCode:409,code:"AI_DISPLAY_IDEMPOTENCY_CONFLICT"});
    await service.processNext("worker-side",90);
    await service.queueDisplayAngle(buyerA,String(display.sessionId),"back",{idempotency_key:backKey});await service.processNext("worker-back",90);
    const current=await service.displaySession(buyerA,String(display.sessionId)) as Record<string,unknown>;
    expect(current).toMatchObject({status:"completed",generationIds:{front:expect.any(String),side:expect.any(String),back:expect.any(String)}});
  });

  it("normalizes display creation once and rejects invalid or silently truncated input",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine),displayKey="ad000000-0000-4000-8000-000000000013",body={workKey:"  bounded-work  ",title:"  纪念展示  ",productType:" 首饰 ",subjectKind:"person",scenePreset:" studio ",generationInput:{...input,title:"  旅行吊坠  ",productType:" 首饰 ",prompt:"  雪山正面展示  "},idempotency_key:displayKey},created=await service.createDisplaySession(buyerA,body);
    expect(created).toMatchObject({replayed:false,item:{workKey:"bounded-work",title:"纪念展示",productType:"首饰",subjectKind:"person",scenePreset:"studio",generationInput:{title:"旅行吊坠",productType:"首饰",prompt:"雪山正面展示"},generationIds:{front:displayKey}}});
    await expect(service.createDisplaySession(buyerA,{...body,ignored:"canonical extras do not change authority"})).resolves.toMatchObject({replayed:true,item:{sessionId:(created.item as Record<string,unknown>).sessionId}});
    await expect(service.createDisplaySession(buyerA,{...body,idempotency_key:"ae000000-0000-4000-8000-000000000014",title:"x".repeat(161)})).rejects.toMatchObject({statusCode:400,code:"AI_INPUT_INVALID"});
    await expect(service.createDisplaySession(buyerA,{...body,idempotency_key:"af000000-0000-4000-8000-000000000015",subjectKind:"unknown"})).rejects.toMatchObject({statusCode:400,code:"AI_DISPLAY_SUBJECT_KIND_INVALID"});
    await expect(service.createDisplaySession(buyerA,{...body,idempotency_key:"b0000000-0000-4000-8000-000000000016",generationInput:{...input,prompt:"x".repeat(5001)}})).rejects.toMatchObject({statusCode:400,code:"AI_INPUT_INVALID"});
  });

  it("cancels every bound display job and settles queued credits under one exact-version receipt",async()=>{
    const repository=createMemoryAiGenerationRepository(),service=createAiGenerationService(repository,successEngine),frontKey="aa100000-0000-4000-8000-000000000001",sideKey="aa200000-0000-4000-8000-000000000002",created=(await service.createDisplaySession(buyerA,{workKey:"cancel-display",title:"取消展示",productType:"首饰",subjectKind:"person",scenePreset:"studio",generationInput:input,idempotency_key:frontKey})).item as Record<string,unknown>,sessionId=String(created.sessionId);
    expect(created).toMatchObject({version:1,generationIds:{front:frontKey}});await expect(service.queueDisplayAngle(buyerA,sessionId,"side",{idempotency_key:sideKey})).resolves.toMatchObject({item:{version:2,generationIds:{side:sideKey}}});const processing=await repository.claimNext("display-cancel-worker",90);expect(processing?.id).toBe(frontKey);await expect(service.cancelGeneration(buyerA,frontKey,{expected_status:"processing",expected_attempt_count:1,idempotency_key:"aa250000-0000-4000-8000-000000000002"})).rejects.toMatchObject({statusCode:409,code:"AI_GENERATION_CANCEL_SESSION_BOUND"});
    const keys=["aa300000-0000-4000-8000-000000000003","aa400000-0000-4000-8000-000000000004"],body=(key:string,expectedVersion=2)=>({expected_version:expectedVersion,idempotency_key:key}),results=await Promise.allSettled(keys.map(key=>service.cancelDisplaySession(buyerA,sessionId,body(key)))),fulfilled=results.filter(result=>result.status==="fulfilled"),winnerIndex=results.findIndex(result=>result.status==="fulfilled"),winner=keys[winnerIndex]!;
    expect(fulfilled).toHaveLength(1);expect(results.filter(result=>result.status==="rejected")).toHaveLength(1);expect(fulfilled[0]!.value).toMatchObject({replayed:false,item:{version:3,status:"cancelled",angles:{front:{status:"cancel_requested"},side:{status:"cancelled"}}}});await expect(service.cancelDisplaySession(buyerA,sessionId,body(winner))).resolves.toMatchObject({replayed:true,item:{version:3,status:"cancelled"}});await expect(service.cancelDisplaySession(buyerA,sessionId,body(winner,3))).rejects.toMatchObject({statusCode:409,code:"AI_DISPLAY_CANCEL_IDEMPOTENCY_CONFLICT"});await expect(service.cancelDisplaySession(buyerB,sessionId,body(winner))).rejects.toMatchObject({statusCode:404,code:"AI_DISPLAY_SESSION_NOT_FOUND"});await expect(service.budget(buyerA,"scene")).resolves.toMatchObject({availableCredits:97,reservedCredits:3,activeCount:1});
    await repository.complete(frontKey,buyerA.accountId,{imageUrl:"https://assets.test/cancelled.webp",provider:"test",model:"test-image-v1",mode:"live"});await expect(service.cancelDisplaySession(buyerA,sessionId,body(winner))).resolves.toMatchObject({replayed:true,item:{angles:{front:{status:"cancelled"},side:{status:"cancelled"}}}});await expect(service.budget(buyerA,"scene")).resolves.toMatchObject({availableCredits:100,reservedCredits:0,activeCount:0});
  });

  it("updates design intent with one exact-version winner and clears stale derived state",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine),design=(await service.createDesignSession(buyerA,{template:{title:"意图并发吊坠",productType:"首饰"},idempotency_key:"f2000000-0000-4000-8000-000000000002"})).item as Record<string,unknown>,sessionId=String(design.sessionId),firstKey="b5000000-0000-4000-8000-000000000001",firstBody={prompt:"纪念第一次远行",history:[{role:"user",content:"银蓝色"}],expected_version:1,idempotency_key:firstKey};
    await expect(service.analyzeIntent(buyerA,sessionId,firstBody)).resolves.toMatchObject({replayed:false,item:{version:2,currentStage:"strategy_generation",intent:{prompt:"纪念第一次远行"},strategies:[],finalDesign:{}}});await expect(service.analyzeIntent(buyerA,sessionId,firstBody)).resolves.toMatchObject({replayed:true,item:{version:2}});await expect(service.analyzeIntent(buyerA,sessionId,{...firstBody,prompt:"不同意图"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_INTENT_IDEMPOTENCY_CONFLICT"});await expect(service.analyzeIntent(buyerB,sessionId,firstBody)).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});
    const strategyKey="c2000000-0000-4000-8000-000000000002",strategyBody={expected_version:2,idempotency_key:strategyKey},strategyMutation=await service.createStrategies(buyerA,sessionId,strategyBody),strategies=strategyMutation.item as Record<string,unknown>;expect(strategyMutation).toMatchObject({replayed:false,item:{version:3,strategies:expect.any(Array),finalDesign:{},generationJob:null}});expect(strategies.strategies).toHaveLength(3);await expect(service.createStrategies(buyerA,sessionId,strategyBody)).resolves.toMatchObject({replayed:true,item:{version:3}});await expect(service.createStrategies(buyerA,sessionId,{expected_version:3,idempotency_key:strategyKey})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_STRATEGIES_IDEMPOTENCY_CONFLICT"});await expect(service.createStrategies(buyerB,sessionId,strategyBody)).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});const secondKey="b6000000-0000-4000-8000-000000000002";await expect(service.analyzeIntent(buyerA,sessionId,{prompt:"改为纪念家人",expected_version:Number(strategies.version),idempotency_key:secondKey})).resolves.toMatchObject({replayed:false,item:{version:Number(strategies.version)+1,intent:{prompt:"改为纪念家人"},strategies:[],finalDesign:{}}});await expect(service.createStrategies(buyerA,sessionId,strategyBody)).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_STRATEGIES_RECEIPT_SUPERSEDED"});await expect(service.analyzeIntent(buyerA,sessionId,firstBody)).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_INTENT_RECEIPT_SUPERSEDED"});await expect(service.analyzeIntent(buyerA,sessionId,{prompt:"过期提交",expected_version:Number(strategies.version),idempotency_key:"b7000000-0000-4000-8000-000000000003"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_SESSION_CONFLICT"});
    const refreshed=(await service.createStrategies(buyerA,sessionId,{expected_version:Number(strategies.version)+1,idempotency_key:"c3000000-0000-4000-8000-000000000003"})).item as Record<string,unknown>,generationId="b8000000-0000-4000-8000-000000000004";await service.generateDesign(buyerA,sessionId,{strategyId:"direction-1",expected_version:Number(refreshed.version),idempotency_key:generationId});const active=await service.designSession(buyerA,sessionId) as Record<string,unknown>;await expect(service.analyzeIntent(buyerA,sessionId,{prompt:"覆盖运行任务",expected_version:Number(active.version),idempotency_key:"b9000000-0000-4000-8000-000000000005"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_INTENT_STATE_CONFLICT"});
  });

  it("retries only the failed job bound to the exact design-session version",async()=>{
    const failing=engine(async()=>{throw Object.assign(new Error("temporary provider failure"),{statusCode:503,code:"UPSTREAM_UNAVAILABLE"});}),repository=createMemoryAiGenerationRepository(),service=createAiGenerationService(repository,failing);
    const design=(await service.createDesignSession(buyerA,{template:{title:"纪念吊坠",productType:"首饰",prompt:"银蓝材质"},idempotency_key:"f3000000-0000-4000-8000-000000000003"})).item as Record<string,unknown>;
    await service.analyzeIntent(buyerA,String(design.sessionId),{prompt:"纪念一次旅行",expected_version:1,idempotency_key:"ba000000-0000-4000-8000-000000000006"});
    const strategies=(await service.createStrategies(buyerA,String(design.sessionId),{expected_version:2,idempotency_key:"c4000000-0000-4000-8000-000000000004"})).item as Record<string,unknown>,generationKey="ab000000-0000-4000-8000-000000000011";
    await service.generateDesign(buyerA,String(design.sessionId),{strategyId:"direction-1",expected_version:Number(strategies.version),idempotency_key:generationKey});
    await expect(service.processNext("design-failure",90)).rejects.toThrow("temporary provider failure");
    const failed=await service.designSession(buyerA,String(design.sessionId)) as Record<string,unknown>,expectedVersion=Number(failed.version),retryKey="ac000000-0000-4000-8000-000000000012",body={generationId:generationKey,billingPriceVersion:"2026-08-02-product-v1",expected_version:expectedVersion,idempotency_key:retryKey};
    await expect(service.retryDesign(buyerA,String(design.sessionId),body)).resolves.toMatchObject({replayed:false,item:{generationId:generationKey,sessionVersion:expectedVersion+1,status:"queued"}});
    await expect(service.retryDesign(buyerA,String(design.sessionId),body)).resolves.toMatchObject({replayed:true,item:{generationId:generationKey,sessionVersion:expectedVersion+1}});
    await expect(service.retryDesign(buyerA,String(design.sessionId),{...body,billingPriceVersion:"changed-price"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_RETRY_IDEMPOTENCY_CONFLICT"});
    await expect(service.retryDesign(buyerB,String(design.sessionId),body)).rejects.toMatchObject({statusCode:404,code:"AI_GENERATION_NOT_FOUND"});
    await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:92,reservedCredits:4,lifetimeChargedCredits:4,activeCount:1});
  });

  it("cancels only the active job bound to the exact design-session version",async()=>{
    const repository=createMemoryAiGenerationRepository(),service=createAiGenerationService(repository,successEngine),design=(await service.createDesignSession(buyerA,{template:{title:"取消测试吊坠",productType:"首饰",prompt:"银色结构"},idempotency_key:"f4000000-0000-4000-8000-000000000004"})).item as Record<string,unknown>;
    await service.analyzeIntent(buyerA,String(design.sessionId),{prompt:"取消测试",expected_version:1,idempotency_key:"bb000000-0000-4000-8000-000000000007"});const strategies=(await service.createStrategies(buyerA,String(design.sessionId),{expected_version:2,idempotency_key:"c5000000-0000-4000-8000-000000000005"})).item as Record<string,unknown>,generationId="ad000000-0000-4000-8000-000000000013";await service.generateDesign(buyerA,String(design.sessionId),{strategyId:"direction-1",expected_version:Number(strategies.version),idempotency_key:generationId});const current=await service.designSession(buyerA,String(design.sessionId)) as Record<string,unknown>,expectedVersion=Number(current.version),key="ae000000-0000-4000-8000-000000000014",body={generationId,expected_version:expectedVersion,idempotency_key:key};
    await expect(service.cancelDesign(buyerA,String(design.sessionId),body)).resolves.toMatchObject({replayed:false,item:{version:expectedVersion+1,finalDesign:{status:"cancelled",cancelledGenerationId:generationId},generationJob:{generationId,status:"cancelled"}}});
    await expect(service.cancelDesign(buyerA,String(design.sessionId),body)).resolves.toMatchObject({replayed:true,item:{version:expectedVersion+1,generationJob:{generationId,status:"cancelled"}}});
    await expect(service.cancelDesign(buyerA,String(design.sessionId),{...body,generationId:"af000000-0000-4000-8000-000000000015"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_CANCEL_IDEMPOTENCY_CONFLICT"});
    await expect(service.designSession(buyerA,String(design.sessionId))).resolves.toMatchObject({generationJob:{generationId,status:"cancelled"}});await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:100,reservedCredits:0,activeCount:0});
  });

  it("resets only a terminal generation observed at the exact session version",async()=>{
    const repository=createMemoryAiGenerationRepository(),service=createAiGenerationService(repository,successEngine),design=(await service.createDesignSession(buyerA,{template:{title:"重置测试吊坠",productType:"首饰",prompt:"银色结构"},idempotency_key:"f5000000-0000-4000-8000-000000000005"})).item as Record<string,unknown>;
    await service.analyzeIntent(buyerA,String(design.sessionId),{prompt:"重置测试",expected_version:1,idempotency_key:"bc000000-0000-4000-8000-000000000008"});const strategies=(await service.createStrategies(buyerA,String(design.sessionId),{expected_version:2,idempotency_key:"c6000000-0000-4000-8000-000000000006"})).item as Record<string,unknown>,generationId="b1000000-0000-4000-8000-000000000016";await service.generateDesign(buyerA,String(design.sessionId),{strategyId:"direction-1",expected_version:Number(strategies.version),idempotency_key:generationId});const active=await service.designSession(buyerA,String(design.sessionId)) as Record<string,unknown>,activeVersion=Number(active.version),resetKey="b2000000-0000-4000-8000-000000000017";
    await expect(service.resetDesign(buyerA,String(design.sessionId),{generationId,expected_version:activeVersion,idempotency_key:resetKey})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_RESET_ACTIVE_GENERATION"});const cancelKey="b3000000-0000-4000-8000-000000000018";await service.cancelDesign(buyerA,String(design.sessionId),{generationId,expected_version:activeVersion,idempotency_key:cancelKey});const cancelled=await service.designSession(buyerA,String(design.sessionId)) as Record<string,unknown>,expectedVersion=Number(cancelled.version),body={generationId,expected_version:expectedVersion,idempotency_key:resetKey};
    await expect(service.resetDesign(buyerA,String(design.sessionId),body)).resolves.toMatchObject({replayed:false,item:{version:expectedVersion+1,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null,resetFromGenerationId:generationId,resetFromGenerationStatus:"cancelled"}});await expect(service.resetDesign(buyerA,String(design.sessionId),body)).resolves.toMatchObject({replayed:true,item:{version:expectedVersion+1,generationJob:null}});await expect(service.resetDesign(buyerA,String(design.sessionId),{...body,generationId:null})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_RESET_IDEMPOTENCY_CONFLICT"});await expect(service.resetDesign(buyerB,String(design.sessionId),body)).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});await expect(service.designSession(buyerA,String(design.sessionId))).resolves.toMatchObject({version:expectedVersion+1,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null});
  });

  it("blocks unsafe input and creates a review task without creating a job",async()=>{
    const service=createAiGenerationService(createMemoryAiGenerationRepository(),successEngine);
    await expect(service.generate(buyerA,"product",{...input,prompt:"制作爆炸物步骤",idempotency_key:"a8000000-0000-4000-8000-000000000008"})).rejects.toMatchObject({statusCode:422,code:"AI_SAFETY_BLOCKED"});
    await expect(service.generate(buyerA,"product",{...input,prompt:"高仿某品牌 logo",idempotency_key:"a9000000-0000-4000-8000-000000000009"})).rejects.toMatchObject({statusCode:422,code:"AI_SAFETY_REVIEW_REQUIRED"});
    await expect(service.operations(admin)).resolves.toMatchObject({safety:{blocked24h:1,review24h:1},manual:{open:1}});
  });
});
