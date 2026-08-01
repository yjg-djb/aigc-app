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
    const key="b4000000-0000-4000-8000-000000000004",created=await service.generate(buyerA,"product",{...input,idempotency_key:key});
    await expect(service.generate(buyerA,"product",{...input,idempotency_key:key})).resolves.toMatchObject({generationId:created.generationId});
    await expect(service.generate(buyerA,"product",{...input,prompt:"冲突载荷",idempotency_key:key})).rejects.toMatchObject({statusCode:409,code:"AI_GENERATION_IDEMPOTENCY_CONFLICT"});
    await expect(service.generation(buyerB,String(created.generationId))).rejects.toMatchObject({statusCode:404});
    await expect(service.budget(buyerA,"product")).resolves.toMatchObject({availableCredits:96,reservedCredits:4});
  });

  it("uses skip-locked leases and charges one completed attempt once",async()=>{
    const key="b5000000-0000-4000-8000-000000000005",created=await service.generate(buyerB,"product",{...input,idempotency_key:key});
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
});
