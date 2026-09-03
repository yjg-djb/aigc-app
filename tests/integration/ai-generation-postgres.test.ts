import { afterAll,beforeAll,describe,expect,it } from "vitest";

import type { IdentityPrincipal } from "../../server/context/account.ts";
import type { AiProviderEngine } from "../../server/context/ai-generation.ts";
import type { Database } from "../../server/core/database.ts";
import { createAiGenerationService } from "../../server/orchestration/ai-generation-service.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { postgresSchemaMigrations } from "../../server/storage/postgres/schema-migrations.ts";

const databaseUrl=process.env.TEST_DATABASE_URL,suite=databaseUrl?describe:describe.skip;
const buyerA:IdentityPrincipal={accountId:"b1000000-0000-4000-8000-000000000001",subject:"ai-buyer-a",issuer:"https://identity.test",email:"ai-a@example.test",displayName:"AI 买家 A",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};
const buyerB:IdentityPrincipal={...buyerA,accountId:"b2000000-0000-4000-8000-000000000002",subject:"ai-buyer-b",email:"ai-b@example.test",displayName:"AI 买家 B"};
const admin:IdentityPrincipal={...buyerA,accountId:"b3000000-0000-4000-8000-000000000003",subject:"ai-admin",email:"ai-admin@example.test",displayName:"AI 管理员",role:"admin",assuranceLevel:"aal2"};
const input={title:"旅行纪念吊坠",productType:"首饰",prompt:"保留结构，使用银蓝色材质和山脉纹理",referenceImage:"data:image/png;base64,aW1hZ2U="};
const engine:AiProviderEngine={configured:true,provider:"contract",model:"contract-v1",guide:async()=>({status:"ready_to_generate"}),generate:async(_input,_kind,_userId,id)=>({imageUrl:`https://assets.test/${id}.webp`,storagePath:`private/${id}.webp`,provider:"contract",model:"contract-v1",mode:"live",providerRequestId:`provider-${id}`})};

suite.sequential("AI generation PostgreSQL contract",()=>{
  let database:Database;let repository:ReturnType<typeof createPostgresAiGenerationRepository>;let service:ReturnType<typeof createAiGenerationService>;
  beforeAll(async()=>{database=createPostgresDatabase({connectionString:databaseUrl||"",applicationName:"ai-generation-contract",maxConnections:8});await applyPostgresMigrations(database,postgresSchemaMigrations);repository=createPostgresAiGenerationRepository(database);service=createAiGenerationService(repository,engine);await Promise.all([repository.ensurePrincipal(buyerA),repository.ensurePrincipal(buyerB),repository.ensurePrincipal(admin)]);});
  afterAll(async()=>database.close());

  it("enforces idempotency, ownership and transactional credit reservation",async()=>{
    const key="b4000000-0000-4000-8000-000000000004",created=(await service.generate(buyerA,"product",{...input,idempotency_key:key})).item;
    await expect(service.generate(buyerA,"product",{...input,idempotency_key:key})).resolves.toMatchObject({replayed:true,item:{generationId:created.generationId}});
    await expect(service.generate(buyerA,"product",{...input,prompt:"冲突载荷",idempotency_key:key})).rejects.toMatchObject({statusCode:409,code:"AI_GENERATION_IDEMPOTENCY_CONFLICT"});
    await expect(service.generation(buyerB,String(created.generationId))).rejects.toMatchObject({statusCode:404});
    await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:96,reservedCredits:4});
  });

  it("uses skip-locked leases and charges one completed attempt once",async()=>{
    const key="b5000000-0000-4000-8000-000000000005",created=(await service.generate(buyerB,"product",{...input,idempotency_key:key})).item;
    const claimed=await Promise.all([repository.claimNext("worker-one",90),repository.claimNext("worker-two",90)]),jobs=claimed.filter(Boolean);
    expect(jobs).toHaveLength(2);
    const owned=jobs.find(job=>job?.id===created.generationId);expect(owned).toBeTruthy();
    if(owned){await repository.markProviderInvoked(owned.id,owned.attempt_count);await repository.complete(owned.id,owned.user_id,await engine.generate(owned.input,owned.kind,owned.user_id,owned.id));}
    const other=jobs.find(job=>job?.id!==created.generationId);if(other)await repository.requestCancellation(other.user_id,other.id).then(()=>repository.complete(other.id,other.user_id,{imageUrl:"https://assets.test/cancelled.webp",provider:"contract",model:"contract-v1",mode:"live"}));
    await expect(service.budget(buyerB,"product")).resolves.toMatchObject({availableCredits:96,reservedCredits:0,lifetimeChargedCredits:4});
  });

  it("stores preflight safety evidence without a dangling job foreign key",async()=>{
    await expect(service.generate(buyerA,"product",{...input,prompt:"高仿品牌 logo",idempotency_key:"b6000000-0000-4000-8000-000000000006"})).rejects.toMatchObject({statusCode:422,code:"AI_SAFETY_REVIEW_REQUIRED"});
    const dashboard=await service.operations(admin);expect(dashboard).toMatchObject({safety:{review24h:1},manual:{open:1}});
    const task=await database.query<{generation_id:string|null}>("select generation_id from ai_manual_tasks where task_type='safety_review' order by created_at desc limit 1");expect(task.rows[0]?.generation_id).toBeNull();
    const evidence=await database.query<{id:string}>("select id from ai_generation_safety_events where decision='review' order by created_at desc limit 1");
    await expect(database.query("delete from ai_generation_safety_events where id=$1::uuid",[evidence.rows[0]?.id])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);
  });

  it("persists worker health and idempotent operator actions with the real reason",async()=>{
    await service.heartbeat("contract-worker");
    const dashboard=await service.operations(admin) as {health:{workers:readonly Record<string,unknown>[]};manual:{tasks:readonly Record<string,unknown>[]}};
    expect(dashboard.health.workers).toEqual(expect.arrayContaining([expect.objectContaining({worker_id:"contract-worker"})]));
    const task=dashboard.manual.tasks[0];expect(task).toBeTruthy();const key="b7000000-0000-4000-8000-000000000007";
    const first=await service.operateManualTask(admin,String(task?.id),{action:"claim",reason:"安排安全专员复核",idempotency_key:key});
    const replay=await service.operateManualTask(admin,String(task?.id),{action:"claim",reason:"安排安全专员复核",idempotency_key:key});
    expect(replay).toEqual(first);expect(first).toMatchObject({status:"in_progress",events:[{reason:"安排安全专员复核"}]});
  });

  it("atomically binds display jobs, credits and caller-owned replay keys",async()=>{
    const createKey="b8000000-0000-4000-8000-000000000008",inputBody={workKey:"display-work",title:"旅行纪念吊坠",productType:"首饰",subjectKind:"person",scenePreset:"studio",generationInput:input,idempotency_key:createKey};
    const mutation=await service.createDisplaySession(buyerA,inputBody) as {item:Record<string,unknown>;replayed:boolean},created=mutation.item;
    expect(mutation.replayed).toBe(false);
    await expect(service.createDisplaySession(buyerA,inputBody)).resolves.toMatchObject({replayed:true,item:{sessionId:created.sessionId,generationIds:{front:createKey}}});
    await expect(service.createDisplaySession(buyerA,{...inputBody,title:"冲突标题"})).rejects.toMatchObject({statusCode:409,code:"AI_DISPLAY_IDEMPOTENCY_CONFLICT"});
    const afterCreate=await service.budget(buyerA,"scene");
    expect(afterCreate).toMatchObject({availableCredits:97,reservedCredits:3,activeCount:1});
    const keys=["b9000000-0000-4000-8000-000000000009","ba000000-0000-4000-8000-000000000010"];
    const competing=await Promise.allSettled(keys.map(key=>service.queueDisplayAngle(buyerA,String(created.sessionId),"side",{idempotency_key:key})));
    expect(competing.filter(result=>result.status==="fulfilled")).toHaveLength(1);
    expect(competing.filter(result=>result.status==="rejected")).toHaveLength(1);
    const authority=await service.displaySession(buyerA,String(created.sessionId)) as Record<string,unknown>,boundSide=String((authority.generationIds as Record<string,unknown>).side),loser=keys.find(key=>key!==boundSide);
    expect(keys).toContain(boundSide);
    const counts=await database.query<{jobs:number;reservations:number}>("select (select count(*)::int from ai_generation_jobs where id=any($1::uuid[])) jobs,(select count(*)::int from ai_credit_reservations where generation_id=any($1::uuid[])) reservations",[keys]);
    expect(counts.rows[0]).toEqual({jobs:1,reservations:1});
    if(loser)await expect(service.generation(buyerA,loser)).rejects.toMatchObject({statusCode:404});
    await expect(service.budget(buyerA,"scene")).resolves.toMatchObject({availableCredits:94,reservedCredits:6,activeCount:2});
    await expect(database.query("update ai_display_sessions set generation_ids=generation_ids||jsonb_build_object('back',generation_ids->>'front') where id=$1::uuid",[created.sessionId])).rejects.toThrow(/AI_DISPLAY_BINDING_DUPLICATE/u);
  });

  it("admits one design job and session version atomically with immutable replay evidence",async()=>{
    const design=await service.createDesignSession(buyerB,{template:{title:"并发设计吊坠",productType:"首饰",prompt:"银色结构"}}) as Record<string,unknown>;
    const intentKeys=["e1000000-0000-4000-8000-000000000001","e2000000-0000-4000-8000-000000000002"],intentBody=(key:string,prompt="纪念一次远行")=>({prompt,history:[{role:"user",content:"银蓝材质"}],expected_version:1,idempotency_key:key}),intents=await Promise.allSettled(intentKeys.map(key=>service.analyzeIntent(buyerB,String(design.sessionId),intentBody(key)))),intentFulfilled=intents.filter((result):result is PromiseFulfilledResult<unknown>=>result.status==="fulfilled"),intentRejected=intents.filter(result=>result.status==="rejected");expect(intentFulfilled).toHaveLength(1);expect(intentRejected).toHaveLength(1);const intentWinnerIndex=intents.findIndex(result=>result.status==="fulfilled"),intentKey=intentKeys[intentWinnerIndex]!;await expect(service.analyzeIntent(buyerB,String(design.sessionId),intentBody(intentKey))).resolves.toMatchObject({replayed:true,item:{version:2,currentStage:"strategy_generation",intent:{prompt:"纪念一次远行"},strategies:[],finalDesign:{}}});await expect(service.analyzeIntent(buyerB,String(design.sessionId),intentBody(intentKey,"冲突意图"))).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_INTENT_IDEMPOTENCY_CONFLICT"});await expect(service.analyzeIntent(buyerA,String(design.sessionId),intentBody(intentKey))).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});
    const intentCounts=await database.query<{receipts:number}>("select count(*)::int receipts from ai_design_intent_receipts where session_id=$1::uuid",[design.sessionId]);expect(intentCounts.rows[0]).toEqual({receipts:1});await expect(database.query("update ai_design_sessions set status='active',current_stage='strategy_generation',intent=jsonb_build_object('prompt','direct bypass'),strategies='[]'::jsonb,final_design='{}'::jsonb,version=version+1 where id=$1::uuid",[design.sessionId])).rejects.toThrow(/AI_DESIGN_INTENT_RECEIPT_REQUIRED/u);await expect(database.query("delete from ai_design_intent_receipts where user_id=$1::uuid and idempotency_key=$2::uuid",[buyerB.accountId,intentKey])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);
    const strategies=await service.createStrategies(buyerB,String(design.sessionId)) as Record<string,unknown>,expectedVersion=Number(strategies.version),keys=["bb000000-0000-4000-8000-000000000011","bc000000-0000-4000-8000-000000000012"],body=(key:string)=>({strategyId:"direction-1",expected_version:expectedVersion,idempotency_key:key});
    const competing=await Promise.allSettled(keys.map(key=>service.generateDesign(buyerB,String(design.sessionId),body(key))));
    const fulfilled=competing.filter((result):result is PromiseFulfilledResult<unknown>=>result.status==="fulfilled"),rejected=competing.filter(result=>result.status==="rejected");
    expect(fulfilled).toHaveLength(1);expect(rejected).toHaveLength(1);
    const winner=String(((fulfilled[0]!.value as {item:Record<string,unknown>}).item).generationId),loser=keys.find(key=>key!==winner)!;
    expect(keys).toContain(winner);
    await expect(service.generateDesign(buyerB,String(design.sessionId),body(winner))).resolves.toMatchObject({replayed:true,item:{generationId:winner,sessionId:design.sessionId,sessionVersion:expectedVersion+1}});
    await expect(service.generateDesign(buyerB,String(design.sessionId),{...body(winner),strategyId:"direction-2"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_GENERATION_IDEMPOTENCY_CONFLICT"});
    await expect(service.generateDesign(buyerA,String(design.sessionId),body(winner))).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});
    const counts=await database.query<{jobs:number;reservations:number;safety:number;receipts:number}>("select (select count(*)::int from ai_generation_jobs where id=any($1::uuid[])) jobs,(select count(*)::int from ai_credit_reservations where generation_id=any($1::uuid[])) reservations,(select count(*)::int from ai_generation_safety_events where generation_id=any($1::uuid[])) safety,(select count(*)::int from ai_design_generation_receipts where idempotency_key=any($1::uuid[])) receipts",[keys]);
    expect(counts.rows[0]).toEqual({jobs:1,reservations:1,safety:1,receipts:1});
    await expect(service.designSession(buyerB,String(design.sessionId))).resolves.toMatchObject({version:expectedVersion+1,currentStage:"visual_generation",finalDesign:{status:"generating",activeGenerationId:winner,pendingStrategyId:"direction-1"},generationJob:{generationId:winner}});
    await expect(service.generation(buyerB,loser)).rejects.toMatchObject({statusCode:404,code:"AI_GENERATION_NOT_FOUND"});
    await expect(database.query("update ai_design_sessions set final_design=jsonb_set(final_design,'{activeGenerationId}',to_jsonb($2::text)) where id=$1::uuid",[design.sessionId,loser])).rejects.toThrow(/AI_DESIGN_GENERATION_BINDING_TARGET_INVALID/u);
    await expect(database.query("delete from ai_design_generation_receipts where idempotency_key=$1::uuid",[winner])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);

    let claimed=await repository.claimNext("design-retry-worker",90);for(let attempt=0;claimed&&claimed.id!==winner&&attempt<8;attempt+=1){await repository.requestCancellation(claimed.user_id,claimed.id);await repository.complete(claimed.id,claimed.user_id,{imageUrl:"https://assets.test/cancelled.webp",provider:"contract",model:"contract-v1",mode:"live"});claimed=await repository.claimNext("design-retry-worker",90);}expect(claimed?.id).toBe(winner);
    await repository.fail(winner,buyerB.accountId,{code:"TRANSIENT_PROVIDER_FAILURE",message:"provider temporarily unavailable",retryable:true});
    const failedSession=await service.designSession(buyerB,String(design.sessionId)) as Record<string,unknown>,retryVersion=Number(failedSession.version),retryKeys=["bd000000-0000-4000-8000-000000000013","be000000-0000-4000-8000-000000000014"],priceVersion="2026-08-02-product-v1",retryBody=(key:string)=>({generationId:winner,billingPriceVersion:priceVersion,expected_version:retryVersion,idempotency_key:key});
    const retries=await Promise.allSettled(retryKeys.map(key=>service.retryDesign(buyerB,String(design.sessionId),retryBody(key))));
    const retryFulfilled=retries.filter((result):result is PromiseFulfilledResult<unknown>=>result.status==="fulfilled"),retryRejected=retries.filter(result=>result.status==="rejected");expect(retryFulfilled).toHaveLength(1);expect(retryRejected).toHaveLength(1);
    const retryWinnerIndex=retries.findIndex(result=>result.status==="fulfilled"),retryKey=retryKeys[retryWinnerIndex]!;
    await expect(service.retryDesign(buyerB,String(design.sessionId),retryBody(retryKey))).resolves.toMatchObject({replayed:true,item:{generationId:winner,sessionId:design.sessionId,sessionVersion:retryVersion+1}});
    await expect(service.retryDesign(buyerB,String(design.sessionId),{...retryBody(retryKey),billingPriceVersion:"changed-price"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_RETRY_IDEMPOTENCY_CONFLICT"});
    await expect(service.retryDesign(buyerA,String(design.sessionId),retryBody(retryKey))).rejects.toMatchObject({statusCode:404,code:"AI_GENERATION_NOT_FOUND"});
    const retryCounts=await database.query<{reservations:number;safety:number;receipts:number}>("select (select count(*)::int from ai_credit_reservations where generation_id=$1::uuid) reservations,(select count(*)::int from ai_generation_safety_events where generation_id=$1::uuid) safety,(select count(*)::int from ai_design_generation_retry_receipts where generation_id=$1::uuid) receipts",[winner]);expect(retryCounts.rows[0]).toEqual({reservations:2,safety:2,receipts:1});
    await expect(service.designSession(buyerB,String(design.sessionId))).resolves.toMatchObject({version:retryVersion+1,finalDesign:{status:"generating",activeGenerationId:winner},generationJob:{generationId:winner,status:"queued"}});
    await expect(database.query("delete from ai_design_generation_retry_receipts where idempotency_key=$1::uuid",[retryKey])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);

    await expect(service.processNext("design-apply-worker",90)).resolves.toMatchObject({id:winner,status:"completed"});
    const unrelated="c1000000-0000-4000-8000-000000000015";await service.generate(buyerB,"product",{...input,idempotency_key:unrelated});await expect(service.processNext("design-unrelated-worker",90)).resolves.toMatchObject({id:unrelated,status:"completed"});
    const ready=await service.designSession(buyerB,String(design.sessionId)) as Record<string,unknown>,applyVersion=Number(ready.version),applyKeys=["c2000000-0000-4000-8000-000000000016","c3000000-0000-4000-8000-000000000017"],applyBody=(key:string,generationId=winner)=>({generationId,expected_version:applyVersion,idempotency_key:key});
    await expect(service.applyDesign(buyerB,String(design.sessionId),applyBody("c4000000-0000-4000-8000-000000000018",unrelated))).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_APPLY_TARGET_CONFLICT"});
    const applies=await Promise.allSettled(applyKeys.map(key=>service.applyDesign(buyerB,String(design.sessionId),applyBody(key)))),applyFulfilled=applies.filter((result):result is PromiseFulfilledResult<unknown>=>result.status==="fulfilled"),applyRejected=applies.filter(result=>result.status==="rejected"),applyDiagnostics=applies.map(result=>result.status==="fulfilled"?{status:result.status}:{status:result.status,code:(result.reason as {code?:string}).code,message:(result.reason as Error).message});expect(applyFulfilled,JSON.stringify(applyDiagnostics)).toHaveLength(1);expect(applyRejected).toHaveLength(1);
    const applyWinnerIndex=applies.findIndex(result=>result.status==="fulfilled"),applyKey=applyKeys[applyWinnerIndex]!;
    await expect(service.applyDesign(buyerB,String(design.sessionId),applyBody(applyKey))).resolves.toMatchObject({replayed:true,item:{status:"completed",version:applyVersion+1,finalDesign:{appliedGenerationId:winner,imageUrl:`https://assets.test/${winner}.webp`},generationJob:{generationId:winner,status:"completed"}}});
    await expect(service.applyDesign(buyerB,String(design.sessionId),applyBody(applyKey,unrelated))).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_APPLY_IDEMPOTENCY_CONFLICT"});
    await expect(service.applyDesign(buyerA,String(design.sessionId),applyBody(applyKey))).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});
    const applyCounts=await database.query<{receipts:number}>("select count(*)::int receipts from ai_design_generation_apply_receipts where session_id=$1::uuid",[design.sessionId]);expect(applyCounts.rows[0]).toEqual({receipts:1});
    await expect(database.query("update ai_design_sessions set final_design=jsonb_set(jsonb_set(final_design,'{appliedGenerationId}',to_jsonb($2::text)),'{generationId}',to_jsonb($2::text)) where id=$1::uuid",[design.sessionId,unrelated])).rejects.toThrow(/AI_DESIGN_APPLY_BINDING_TARGET_INVALID/u);
    await expect(database.query("delete from ai_design_generation_apply_receipts where user_id=$1::uuid and idempotency_key=$2::uuid",[buyerB.accountId,applyKey])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);

    const cancelDesign=await service.createDesignSession(buyerB,{template:{title:"取消并发设计",productType:"首饰",prompt:"银色结构"}}) as Record<string,unknown>;await service.analyzeIntent(buyerB,String(cancelDesign.sessionId),{prompt:"取消并发测试",expected_version:1,idempotency_key:"e3000000-0000-4000-8000-000000000003"});const cancelStrategies=await service.createStrategies(buyerB,String(cancelDesign.sessionId)) as Record<string,unknown>,cancelGeneration="c5000000-0000-4000-8000-000000000019";await service.generateDesign(buyerB,String(cancelDesign.sessionId),{strategyId:"direction-1",expected_version:Number(cancelStrategies.version),idempotency_key:cancelGeneration});const cancelReady=await service.designSession(buyerB,String(cancelDesign.sessionId)) as Record<string,unknown>,cancelVersion=Number(cancelReady.version),cancelKeys=["c6000000-0000-4000-8000-000000000020","c7000000-0000-4000-8000-000000000021"],cancelBody=(key:string,generationId=cancelGeneration)=>({generationId,expected_version:cancelVersion,idempotency_key:key});
    await expect(service.resetDesign(buyerB,String(cancelDesign.sessionId),{generationId:cancelGeneration,expected_version:cancelVersion,idempotency_key:"c8000000-0000-4000-8000-000000000022"})).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_RESET_ACTIVE_GENERATION"});
    const cancellations=await Promise.allSettled(cancelKeys.map(key=>service.cancelDesign(buyerB,String(cancelDesign.sessionId),cancelBody(key)))),cancelFulfilled=cancellations.filter((result):result is PromiseFulfilledResult<unknown>=>result.status==="fulfilled"),cancelRejected=cancellations.filter(result=>result.status==="rejected");expect(cancelFulfilled).toHaveLength(1);expect(cancelRejected).toHaveLength(1);const cancelWinnerIndex=cancellations.findIndex(result=>result.status==="fulfilled"),cancelKey=cancelKeys[cancelWinnerIndex]!;
    await expect(service.cancelDesign(buyerB,String(cancelDesign.sessionId),cancelBody(cancelKey))).resolves.toMatchObject({replayed:true,item:{version:cancelVersion+1,finalDesign:{status:"cancelled",cancelledGenerationId:cancelGeneration},generationJob:{generationId:cancelGeneration,status:"cancelled"}}});await expect(service.cancelDesign(buyerB,String(cancelDesign.sessionId),cancelBody(cancelKey,unrelated))).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_CANCEL_IDEMPOTENCY_CONFLICT"});await expect(service.cancelDesign(buyerA,String(cancelDesign.sessionId),cancelBody(cancelKey))).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});await expect(service.designSession(buyerB,String(cancelDesign.sessionId))).resolves.toMatchObject({generationJob:{generationId:cancelGeneration,status:"cancelled"}});
    const cancelCounts=await database.query<{receipts:number}>("select count(*)::int receipts from ai_design_generation_cancel_receipts where session_id=$1::uuid",[cancelDesign.sessionId]);expect(cancelCounts.rows[0]).toEqual({receipts:1});await expect(database.query("update ai_design_sessions set final_design=jsonb_set(final_design,'{cancelledGenerationId}',to_jsonb($2::text)) where id=$1::uuid",[cancelDesign.sessionId,unrelated])).rejects.toThrow(/AI_DESIGN_CANCEL_BINDING_TARGET_INVALID/u);await expect(database.query("delete from ai_design_generation_cancel_receipts where user_id=$1::uuid and idempotency_key=$2::uuid",[buyerB.accountId,cancelKey])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);

    const resetVersion=cancelVersion+1,resetKeys=["d1000000-0000-4000-8000-000000000023","d2000000-0000-4000-8000-000000000024"],resetBody=(key:string,generationId:string|null=cancelGeneration)=>({generationId,expected_version:resetVersion,idempotency_key:key});
    await expect(database.query("update ai_design_sessions set status='active',current_stage='strategy_generation',final_design='{}'::jsonb,version=version+1 where id=$1::uuid",[cancelDesign.sessionId])).rejects.toThrow(/AI_DESIGN_RESET_RECEIPT_REQUIRED/u);
    const resets=await Promise.allSettled(resetKeys.map(key=>service.resetDesign(buyerB,String(cancelDesign.sessionId),resetBody(key)))),resetFulfilled=resets.filter((result):result is PromiseFulfilledResult<unknown>=>result.status==="fulfilled"),resetRejected=resets.filter(result=>result.status==="rejected");expect(resetFulfilled).toHaveLength(1);expect(resetRejected).toHaveLength(1);const resetWinnerIndex=resets.findIndex(result=>result.status==="fulfilled"),resetKey=resetKeys[resetWinnerIndex]!;
    await expect(service.resetDesign(buyerB,String(cancelDesign.sessionId),resetBody(resetKey))).resolves.toMatchObject({replayed:true,item:{version:resetVersion+1,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null,resetFromGenerationId:cancelGeneration,resetFromGenerationStatus:"cancelled"}});await expect(service.resetDesign(buyerB,String(cancelDesign.sessionId),resetBody(resetKey,null))).rejects.toMatchObject({statusCode:409,code:"AI_DESIGN_RESET_IDEMPOTENCY_CONFLICT"});await expect(service.resetDesign(buyerA,String(cancelDesign.sessionId),resetBody(resetKey))).rejects.toMatchObject({statusCode:404,code:"AI_DESIGN_SESSION_NOT_FOUND"});await expect(service.designSession(buyerB,String(cancelDesign.sessionId))).resolves.toMatchObject({version:resetVersion+1,status:"active",currentStage:"strategy_generation",finalDesign:{},generationJob:null});
    const resetCounts=await database.query<{receipts:number}>("select count(*)::int receipts from ai_design_session_reset_receipts where session_id=$1::uuid",[cancelDesign.sessionId]);expect(resetCounts.rows[0]).toEqual({receipts:1});await expect(database.query("delete from ai_design_session_reset_receipts where user_id=$1::uuid and idempotency_key=$2::uuid",[buyerB.accountId,resetKey])).rejects.toThrow(/AI_EVIDENCE_IMMUTABLE/u);
  });
});
