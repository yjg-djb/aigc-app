// @vitest-environment node
import { randomUUID } from "node:crypto";
import { afterAll,beforeAll,describe,expect,it,vi } from "vitest";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { privateStorageCandidateMigrations } from "../fixtures/ai-private-storage-migrations.ts";
import { privateStorageLifecycle } from "../fixtures/ai-private-storage-lifecycle.ts";
import { confirmedDesignCandidateMigration } from "../../server/storage/postgres/confirmed-design-candidate.ts";
import { createPostgresConfirmedDesignRepository } from "../../server/storage/postgres/confirmed-design-repository.ts";
import { createPostgresPrivateResultRepository } from "../../server/storage/postgres/ai-private-result-repository.ts";
import { createPostgresDisplayPreparationRepository } from "../../server/storage/postgres/confirmed-design-display-repository.ts";
import { createDisplayAgentPreparationService } from "../../server/orchestration/display-agent-preparation-service.ts";
import { createCreativeAgentDesignIngestionService } from "../../server/orchestration/creative-agent-design-ingestion-service.ts";
import { createPostgresAgentSubmissionRepository } from "../../server/storage/postgres/creative-agent-submission-repository.ts";
import { createPostgresAgentPrivateReceiptRepository } from "../../server/storage/postgres/creative-agent-private-result-repository.ts";
import { reviewedDesignWire } from "../fixtures/creative-agent-reviewed-design.ts";
import { createCreativeAgentArtifactAdapter } from "../../server/integrations/creative-agent-artifact-adapter.ts";

const url=process.env.DESIGN_CONFIRMATION_TEST_DATABASE_URL;
if(url!==undefined&&url!=="postgresql://c_storage:c_synthetic_only@127.0.0.1:56433/design_confirmation")throw Error("ISOLATED_DESIGN_DATABASE_REQUIRED");
describe.skipIf(!url).sequential("confirmed design PostgreSQL persistence",()=>{
  let database:Database,fixture:Awaited<ReturnType<typeof privateStorageLifecycle>>;
  const identityJson=JSON.stringify({fingerprint_version:"1.0",specialist_skill_id:"apparel.ski_apparel",product_form:"滑雪服",
    ...Object.fromEntries(["locked_requirements","silhouette_locks","construction_locks","palette","materials","design_elements","placements","protected_zones","required_views","allowed_presentation_changes","forbidden_presentation_changes"].map(key=>[key,[]]))});
  let source:Parameters<ReturnType<typeof createPostgresConfirmedDesignRepository>["registerReviewedSource"]>[0];
  let choice:Parameters<ReturnType<typeof createPostgresConfirmedDesignRepository>["confirm"]>[1];
  let confirmationId:string;
  const repo=()=>createPostgresConfirmedDesignRepository(database);
  beforeAll(async()=>{
    database=createPostgresDatabase({connectionString:url!});
    await applyPostgresMigrations(database,[...privateStorageCandidateMigrations,confirmedDesignCandidateMigration]);
    fixture=await privateStorageLifecycle(database);await fixture.expire();await fixture.fresh().scheduler.runOnce();
    expect((await fixture.state()).job?.status).toBe("completed");
    source={generationId:fixture.generationId,userId:fixture.userId,projectId:fixture.artifact.projectId,taskId:fixture.artifact.taskId,taskVersion:1,
      identityJson,briefJson:JSON.stringify({title:"滑雪服",user_request:"蓝色滑雪服",identity_fingerprint:JSON.parse(identityJson)}),assetSha256:fixture.artifact.sha256,qualityReviewId:"synthetic-quality-review"};
  },30000);
  afterAll(async()=>{await fixture?.close();await database?.close();});
  it("stores immutable reviewed metadata and rejects changed content",async()=>{
    await expect(repo().registerReviewedSource({...source,assetSha256:"b".repeat(64)})).rejects.toMatchObject({code:"AI_DESIGN_CONFIRMATION_CONFLICT"});
    await expect(repo().registerReviewedSource({...source,taskId:randomUUID()})).rejects.toThrow("AI_DESIGN_SOURCE_BINDING_INVALID");
    const saved=await repo().registerReviewedSource(source);expect(saved.replayed).toBe(false);
    expect((await repo().registerReviewedSource(source)).replayed).toBe(true);
    await expect(repo().registerReviewedSource({...source,qualityReviewId:"another-review"})).rejects.toMatchObject({code:"AI_DESIGN_CONFIRMATION_CONFLICT"});
    choice={generationId:source.generationId,taskId:source.taskId,taskVersion:1,identitySha256:saved.identitySha256,idempotencyKey:randomUUID()};
  });
  it("returns one confirmation across concurrent requests",async()=>{
    const results=await Promise.all(Array.from({length:6},()=>repo().confirm(source.userId,choice)));
    expect(results.filter(item=>!item.replayed)).toHaveLength(1);expect(new Set(results.map(item=>item.confirmationId)).size).toBe(1);
    confirmationId=results[0]!.confirmationId;
  });
  it("survives reconnect with complete design metadata",async()=>{
    const reconnected=createPostgresDatabase({connectionString:url!});
    try{const row=await createPostgresConfirmedDesignRepository(reconnected).find(source.userId,confirmationId);
      expect(row).toMatchObject({brief_json:source.briefJson,identity_json:source.identityJson,task_id:source.taskId,task_version:1});
    }finally{await reconnected.close();}
  });
  it("prepares a display command from persisted confirmation with a freshly rotated design URL",async()=>{
    let issued=0;
    const adapter=createPostgresDisplayPreparationRepository(database,{async issue(result){return {url:`https://synthetic.invalid/design?ticket=${++issued}`,expiresAt:result.expiresAt};}});
    const modelId=randomUUID(),model=vi.fn(async()=>({url:"https://synthetic.invalid/approved-model"}));
    const service=createDisplayAgentPreparationService(adapter,createPostgresPrivateResultRepository(database),{resolve:model});
    const command=await service.prepare(source.userId,source.projectId,{confirmationId,sourceTaskId:source.taskId,sourceTaskVersion:1,
      identityFingerprintSha256:choice.identitySha256,outputs:["model_display","scene"],scene:"雪地"},modelId);
    const body=JSON.parse(command.body);
    expect(issued).toBe(2);expect(body.design_asset.url).toBe("https://synthetic.invalid/design?ticket=2");
    expect(body.design_brief).toEqual(JSON.parse(source.briefJson));expect(body.options.model_reference_url).toBe("https://synthetic.invalid/approved-model");
    expect(model).toHaveBeenCalledWith(source.userId,modelId);
  });
  it("never issues a design reference for another user",async()=>{
    const issue=vi.fn(async()=>({url:"https://synthetic.invalid/image",expiresAt:fixture.artifact.expiresAt}));
    const adapter=createPostgresDisplayPreparationRepository(database,{issue});
    expect(await adapter.resolve(fixture.foreignUserId,confirmationId)).toBeNull();expect(issue).not.toHaveBeenCalled();
  });
  it.each(["expired","beyond-source","http"])("rejects an invalid %s issued reference",async fault=>{
    const adapter=createPostgresDisplayPreparationRepository(database,{async issue(){return {
      url:fault==="http"?"http://synthetic.invalid/image":"https://synthetic.invalid/image",
      expiresAt:fault==="expired"?new Date(0).toISOString():fault==="beyond-source"?new Date(Date.parse(fixture.artifact.expiresAt)+1000).toISOString():fixture.artifact.expiresAt};}});
    await expect(adapter.resolve(source.userId,confirmationId)).rejects.toMatchObject({code:"AI_DISPLAY_DESIGN_UNAVAILABLE"});
  });
  it("rejects revocation that happens while issuing the upstream-readable reference",async()=>{
    const second=await privateStorageLifecycle(database);
    try{
      await second.expire();await second.fresh().scheduler.runOnce();
      const another={...source,generationId:second.generationId,userId:second.userId,projectId:second.artifact.projectId,taskId:second.artifact.taskId,assetSha256:second.artifact.sha256};
      const saved=await repo().registerReviewedSource(another);
      const confirmed=await repo().confirm(second.userId,{generationId:second.generationId,taskId:another.taskId,taskVersion:1,identitySha256:saved.identitySha256,idempotencyKey:randomUUID()});
      const adapter=createPostgresDisplayPreparationRepository(database,{async issue(result){
        await createPostgresPrivateResultRepository(database).revoke(second.userId,second.generationId);
        return {url:"https://synthetic.invalid/issued-before-revocation",expiresAt:result.expiresAt};
      }});
      await expect(adapter.resolve(second.userId,confirmed.confirmationId)).rejects.toMatchObject({code:"AI_PRIVATE_RESULT_UNAVAILABLE"});
    }finally{await second.close();}
  });
  it("rejects another owner and a stale design version",async()=>{
    expect(await repo().find(fixture.foreignUserId,confirmationId)).toBeNull();
    await expect(repo().confirm(fixture.foreignUserId,choice)).rejects.toMatchObject({statusCode:404});
    await expect(repo().confirm(source.userId,{...choice,taskVersion:2})).rejects.toMatchObject({code:"AI_DESIGN_CONFIRMATION_CONFLICT"});
  });
  it("ingests byte-bound Agent metadata through confirmation into display preparation",async()=>{
    const live=await privateStorageLifecycle(database,undefined,randomUUID());
    try{
      const wire=reviewedDesignWire(live.artifact);
      Object.assign(live.upstreamTask,{task_version:4,result:wire.result,updated_at:new Date().toISOString()});
      const download=vi.fn<typeof fetch>(async()=>new Response(live.bytes,{headers:{"content-type":"image/png"}}));
      const artifacts=createCreativeAgentArtifactAdapter({scopeHash:live.artifact.scopeHash,allowedOrigins:["https://synthetic.invalid"],retentionMs:3600000,fetcher:download});
      live.artifacts.read.mockImplementation(artifacts.read);
      await live.expire();await live.fresh().scheduler.runOnce();
      expect((await live.state()).job?.status).toBe("completed");expect(download).toHaveBeenCalledOnce();
      const task=vi.fn(live.agent.task);
      const ingestion=createCreativeAgentDesignIngestionService({submissions:createPostgresAgentSubmissionRepository(database),
        receipts:createPostgresAgentPrivateReceiptRepository(database),agent:{submissionScope:live.artifact.scopeHash,task},designs:repo()});
      const saved=await ingestion.ingest(live.userId,live.generationId);
      expect(saved.replayed).toBe(false);expect((await ingestion.ingest(live.userId,live.generationId)).replayed).toBe(true);
      const confirmed=await repo().confirm(live.userId,{generationId:live.generationId,taskId:live.artifact.taskId,taskVersion:4,identitySha256:saved.identitySha256,idempotencyKey:randomUUID()});
      expect(await repo().find(live.userId,confirmed.confirmationId)).toMatchObject({task_version:4,quality_review_id:wire.reviewId});
      const adapter=createPostgresDisplayPreparationRepository(database,{async issue(result){return {url:"https://synthetic.invalid/owned-design",expiresAt:result.expiresAt};}});
      const display=createDisplayAgentPreparationService(adapter,createPostgresPrivateResultRepository(database),{async resolve(){return {url:"https://synthetic.invalid/owned-model"};}});
      const command=await display.prepare(live.userId,live.artifact.projectId,{confirmationId:confirmed.confirmationId,sourceTaskId:live.artifact.taskId,sourceTaskVersion:4,
        identityFingerprintSha256:saved.identitySha256,outputs:["model_display"],scene:"雪地"},randomUUID());
      expect(JSON.parse(command.body).design_brief).toEqual(wire.brief);
      expect(task).toHaveBeenCalledTimes(2);
      expect((await live.state()).credits).toMatchObject({lifetime_charged_credits:1,reserved_credits:0});
    }finally{await live.close();}
  });
  it("database guards prevent replacing or deleting confirmed records",async()=>{
    await expect(database.query("update ai_confirmed_design_sources set task_version=2 where generation_id=$1",[source.generationId])).rejects.toThrow("AI_DESIGN_SOURCE_IMMUTABLE");
    await expect(database.query("delete from ai_design_confirmations where id=$1",[confirmationId])).rejects.toThrow("AI_DESIGN_CONFIRMATION_IMMUTABLE");
  });
  it("never revives revoked content through an old confirmation or retry",async()=>{
    await createPostgresPrivateResultRepository(database).revoke(source.userId,source.generationId);
    expect(await repo().find(source.userId,confirmationId)).toBeNull();
    await expect(repo().confirm(source.userId,choice)).rejects.toMatchObject({statusCode:404});
    await expect(repo().registerReviewedSource(source)).rejects.toMatchObject({statusCode:404});
    const issue=vi.fn(async()=>({url:"https://synthetic.invalid/image",expiresAt:fixture.artifact.expiresAt}));
    expect(await createPostgresDisplayPreparationRepository(database,{issue}).resolve(source.userId,confirmationId)).toBeNull();expect(issue).not.toHaveBeenCalled();
  });
});
