// @vitest-environment node
import {randomBytes,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {afterAll,beforeAll,describe,expect,it} from "vitest";
import {accountingFixture} from "../fixtures/alipay-accounting-db.mjs";
import {agentAppResourceFixture} from "../fixtures/agent-app-resources.ts";
import {loadAgentAppResourceConfiguration} from "../../server/candidates/agent-app-resource-configuration.ts";
import {checkDesignerWebHttp} from "../fixtures/designer-web-route-authority.ts";
import {createPostgresPlatformSupervisionRepository} from "../../server/storage/postgres/platform-supervision-repository.ts";
import {checkDesignerContinuationInput} from "../fixtures/designer-continuation-input-check.mjs";
import {createPostgresDesignerRepository} from "../../server/storage/postgres/designer-session-repository.ts";
import {captureDesignerCreate,captureDesignerTurn,designerFingerprint} from "../../server/context/designer-session.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";
import {installExperiencePolicySchema} from "../../server/storage/postgres/ai-experience-policy-schema.ts";
import {installExperienceRuntime} from "../../server/storage/postgres/ai-experience-runtime-schema.ts";
import {installPublicCatalogRuntime} from "../../server/storage/postgres/public-catalog-runtime-schema.ts";
import {installAiOperationsSchema} from "../../server/storage/postgres/ai-operations-schema.ts";
import {runDesignerContinuation} from "../../server/storage/postgres/designer-worker-admission.ts";
import {prepareDesignerContinuation} from "../../server/storage/postgres/designer-continuation-input.ts";
import {agentAppFixture} from "../fixtures/agent-app-runtime.ts";
import {designerGuide} from "../fixtures/designer-guide.ts";
import {createDesignerSessionService} from "../../server/candidates/designer-session-service.ts";
import {resolveTryOnSource,resolveWearableSource} from "../../server/storage/postgres/display-try-on-repository.ts";
import {displayPlatform} from "../fixtures/display-agent-platform.ts";
import {displayResultWire} from "../fixtures/display-agent-result.ts";
import {safetyEnvironment,safetyPng,safetyTransport} from "../fixtures/agent-safety-review.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {applyPostgresMigrations} from "../../server/storage/postgres/migrations.ts";
import {aiExperienceReleaseMigrations} from "../../server/candidates/ai-experience-release-migrations.ts";
import {installDesignerGenerationSchema} from "../../server/storage/postgres/designer-generation-schema.ts";
import {installCreativeMaterialSchema} from "../../server/storage/postgres/creative-material-migration.ts";
import {installOutputReviewSchema} from "../../server/storage/postgres/agent-output-review-schema.ts";
import {installManagedCompanyAssets} from "../../server/storage/postgres/managed-company-assets-candidate.ts";
import {verifyAgentProcessLogin} from "../../server/candidates/agent-scheduler-binding.ts";
import {createPostgresPrivateCleanupRepository} from "../../server/storage/postgres/ai-private-cleanup-repository.ts";
import {createPostgresDisplayCleanupRepository} from "../../server/storage/postgres/display-agent-cleanup-repository.ts";
import {createPostgresPrivateResultRepository} from "../../server/storage/postgres/ai-private-result-repository.ts";
import {createPostgresDisplayResultRepository} from "../../server/storage/postgres/display-agent-result-repository.ts";
import {createDisplayAgentResultService} from "../../server/orchestration/display-agent-result-service.ts";
import {createDisplayAgentArtifactAdapter} from "../../server/integrations/display-agent-artifact-adapter.ts";
import {createPrivateCleanupService} from "../../server/orchestration/ai-private-cleanup-service.ts";
import {createPostgresAgentMediaRepository} from "../../server/storage/postgres/agent-app-media-repository.ts";
import {createPostgresTryOnSourceGrantRepository} from "../../server/storage/postgres/try-on-source-grant-repository.ts";
import {createPostgresWearableSourceGrantRepository} from "../../server/storage/postgres/wearable-source-grant-repository.ts";
import {createPostgresDesignerReferenceRepository} from "../../server/storage/postgres/designer-reference-repository.ts";
import {createAgentCompanyAssetOperations} from "../../server/candidates/agent-company-model-import.ts";
import {createPostgresCompanyAssetRepository} from "../../server/storage/postgres/agent-company-asset-repository.ts";
import {captureCompanyAsset} from "../../server/context/agent-company-asset.ts";
import {safetyHash} from "../../server/context/agent-safety-review.ts";
import {createPostgresSafetyReviewJournal} from "../../server/storage/postgres/agent-safety-review-repository.ts";
import {createTencentImageSafetyProvider} from "../../server/integrations/tencent-image-safety.ts";
import {loadTencentSafetyConfiguration} from "../../server/candidates/agent-safety-configuration.ts";
import {createAgentSafetyReviewService} from "../../server/orchestration/agent-safety-review-service.ts";
import {createTryOnPersonMediaService} from "../../server/orchestration/try-on-person-media-service.ts";
import {createPostgresTryOnPersonMediaRepository} from "../../server/storage/postgres/try-on-person-media-repository.ts";
import {syntheticPrivateS3} from "../fixtures/private-result-s3.ts";
import type {Database} from "../../server/core/database.ts";

const url=process.env.AGENT_ASSET_CLEANUP_TEST_ADMIN_URL;
describe.skipIf(!url).sequential("isolated scheduler private asset cleanup on the installed 0149 ledger",()=>{
  let creativeScope:string,displayScope:string;
  let f:Awaited<ReturnType<typeof accountingFixture>>,admin:Database,worker:Database,web:Database,role:string;
  const close:Array<()=>Promise<void>|void>=[];
  const signal=()=>new AbortController().signal;
  function script(name:string){
    const parameters:Record<string,string>={expected_db:f.name,web_role:f.webRole,runtime_role:f.webRole,ai_worker_role:role,
      creative_scope:creativeScope,display_scope:displayScope,creative_price:"synthetic-price",creative_credits:"2",creative_ttl:"600",creative_provider:"synthetic",creative_model:"local-image",creative_undelivered:"release_undelivered_v1"};
    const sql=readFileSync("ops/consumer-web-runtime-20261206/"+name+".sql","utf8").replaceAll("\r\n","\n")
      .replace(/^\\set ON_ERROR_STOP on\n/u,"").replaceAll("\\gset",";")
      .replace(/:(['"])(expected_db|web_role|runtime_role|ai_worker_role|creative_scope|display_scope|creative_price|creative_credits|creative_ttl|creative_provider|creative_model|creative_undelivered)\1/gu,(_,quote:string,key:string)=>quote+parameters[key]+quote);
    return f.db!.query(sql);
  }
  beforeAll(async()=>{
    f=await accountingFixture(url);admin=createPostgresDatabase({connectionString:url!});
    expect((await admin.query("select 1 from pg_roles where rolname='ido_display_source_eraser_v1'")).rows).toHaveLength(0);
    const resources=agentAppResourceFixture(f.webDsn);try{const config=loadAgentAppResourceConfiguration(resources.environment);creativeScope=config.creative.scopeHash;displayScope=config.display.scopeHash;}finally{resources.close();}
    const db=f.db!;
    await installDesignerGenerationSchema(db);await installCreativeMaterialSchema(db);await installOutputReviewSchema(db);
    await installManagedCompanyAssets(db);await applyPostgresMigrations(db,aiExperienceReleaseMigrations);
    const secret=randomBytes(24).toString("hex");role="assetworker_"+f.tag;
    await admin.query("create role "+role+" login nosuperuser nobypassrls nocreatedb nocreaterole password '"+secret+"'");
    const uri=new URL(f.webDsn);uri.username=role;uri.password=secret;
    worker=createPostgresDatabase({connectionString:uri.href});web=createPostgresDatabase({connectionString:f.webDsn});
    await script("install-agent-scheduler");await script("install-agent-asset-cleanup");await script("install-agent-asset-cleanup");
    await verifyAgentProcessLogin(worker,{mode:"worker",database:f.name,role,release:"a".repeat(40)});
  },60000);
  afterAll(async()=>{
    try{for(const end of close.reverse())await end();await web?.close();await worker?.close();await f?.close();}
    finally{if(admin){try{if(role)await admin.query("drop role if exists "+role);await admin.query("drop role if exists ido_display_source_eraser_v1");await admin.query("drop role if exists ido_consumer_sync_owner");}finally{await admin.close();}}}
  });
  it("denies ordinary Web and prevents the scheduler from choosing or editing arbitrary objects",async()=>{
    for(const db of [web,worker])for(const table of ["ai_private_cleanup_jobs","ai_display_cleanup_jobs","ai_agent_company_assets","ai_personal_try_on_media","ai_wearable_source_grants"]){
      await expect(db.query("select * from public."+table+" limit 0")).rejects.toMatchObject({code:"42501"});
      await expect(db.query("delete from public."+table+" where false")).rejects.toMatchObject({code:"42501"});
    }
    await expect(web.query("select ido_agent_asset_cleanup.prune_grants('media')")).rejects.toMatchObject({code:"42501"});
    await expect(worker.query("select ido_agent_asset_cleanup.prune_grants('other')")).rejects.toThrow("Unknown AI grant");
    expect((await worker.query("select ido_agent_asset_cleanup.check_result('primary',$1,$2,'other','other',$3,'synthetic',null) ok",[randomUUID(),randomUUID(),randomUUID()])).rows).toEqual([{ok:false}]);
  });
  it("revokes only the selected photo/company asset and retains active and managed sources through re-observation",async()=>{
    const db=f.db!,store=syntheticPrivateS3(),storage=store.storage;close.push(()=>storage.close());
    const config=loadTencentSafetyConfiguration({...safetyEnvironment(),AGENT_APP_REVIEW_APPROVAL_REF:randomUUID(),AGENT_APP_REVIEW_MAX_CALLS:"10"});
    const journal=createPostgresSafetyReviewJournal(db),provider=createTencentImageSafetyProvider(config,safetyTransport().fetcher);
    const probe=await createAgentSafetyReviewService(journal,provider,config).probe(randomUUID(),safetyPng,"image/png",signal());
    const review=createAgentSafetyReviewService(journal,provider,{...config,acceptanceId:probe.dataId});
    const ops=createAgentCompanyAssetOperations(db,storage,review),scopedOps=createAgentCompanyAssetOperations(worker,storage,review);
    const hash=safetyHash(safetyPng);
    const company=(userId:string)=>captureCompanyAsset({assetId:randomUUID(),userId,rightsRef:"synthetic-retention",sha256:hash,byteLength:safetyPng.length,contentType:"image/png",storageIdentity:storage.storageIdentity!,expiresAt:null,retention:"until_revoked"});
    const active=company(f.peer),removed=company(f.buyer);
    await ops.ingest(active,safetyPng,signal());await ops.ingest(removed,safetyPng,signal());
    expect(await scopedOps.cleanupNext(signal())).toBe(false);await ops.revoke(f.buyer,removed.assetId);
    const assets=createPostgresCompanyAssetRepository(worker),claim=await assets.claimCleanup();
    expect(claim?.source).toEqual(removed);await expect(assets.finishCleanup(active,claim!.token)).rejects.toThrow();
    await expect(assets.finishCleanup(removed,randomUUID())).rejects.toThrow();
    await db.query("update ai_agent_company_assets set cleanup_after=clock_timestamp() where id=$1",[removed.assetId]);
    expect(await scopedOps.cleanupNext(signal())).toBe(true);expect(await scopedOps.cleanupNext(signal())).toBe(false);
    expect(store.objects.has("/synthetic-ai-private/"+active.objectKey)).toBe(true);expect(store.objects.has("/synthetic-ai-private/"+removed.objectKey)).toBe(false);
    await db.query("update ai_agent_company_assets set cleanup_after=clock_timestamp(),last_absence_at=clock_timestamp()-interval '5 minutes' where id=$1",[removed.assetId]);
    expect(await scopedOps.cleanupNext(signal())).toBe(true);
    expect((await db.query("select cleanup_after::text bound from ai_agent_company_assets where id=$1",[removed.assetId])).rows).toEqual([{bound:"infinity"}]);
    const photos=createPostgresTryOnPersonMediaRepository(db),photoWorker=createPostgresTryOnPersonMediaRepository(worker);
    const opts={retentionMs:3600000,uploadTtlMs:60000,consentVersion:"fixture-v1"};
    const personal=createTryOnPersonMediaService(photos,storage,review,opts),cleanup=createTryOnPersonMediaService(photoWorker,storage,review,opts);
    const begin=(owner:string)=>personal.begin(owner,{idempotencyKey:randomUUID(),sha256:hash,byteLength:safetyPng.length,contentType:"image/png",consent:{accepted:true,version:opts.consentVersion,purpose:"personal_try_on"}});
    const a=await begin(f.buyer),b=await begin(f.peer);
    const live=(await photos.get(f.peer,b.id)).source,target=(await photos.get(f.buyer,a.id)).source;
    await storage.writeQuarantine(live,safetyPng,signal());await storage.writeQuarantine(target,safetyPng,signal());
    expect(await cleanup.cleanupNext(signal())).toBe(false);await photos.revoke(f.buyer,a.id);
    const pc=await photoWorker.claimCleanup();expect(pc?.source).toEqual(target);
    await expect(photoWorker.finishCleanup(live,pc!.token)).rejects.toThrow();await expect(photoWorker.finishCleanup(target,randomUUID())).rejects.toThrow();
    await db.query("update ai_personal_try_on_media set cleanup_after=clock_timestamp() where id=$1",[target.id]);
    expect(await cleanup.cleanupNext(signal())).toBe(true);expect(await cleanup.cleanupNext(signal())).toBe(false);
    expect(store.objects.has("/synthetic-ai-private/"+live.quarantineKey)).toBe(true);expect(store.objects.has("/synthetic-ai-private/"+target.quarantineKey)).toBe(false);
    await db.query("update ai_personal_try_on_media set cleanup_after=clock_timestamp(),last_absence_at=clock_timestamp()-interval '5 minutes' where id=$1",[target.id]);
    expect(await cleanup.cleanupNext(signal())).toBe(true);
    expect((await db.query("select cleanup_after::text bound from ai_personal_try_on_media where id=$1",[target.id])).rows).toEqual([{bound:"infinity"}]);
  });
  it("expires only due media grants and cleans both revoked images while retaining the original active design",async()=>{
    const db=f.db!,h=await displayPlatform(db);close.push(h.source.close);
    const submitted=await h.service.submit(h.fence,h.intent),wire=displayResultWire(submitted.submission);
    const result=createPostgresDisplayResultRepository(db);
    const publish=createDisplayAgentResultService({submissions:h.repository,repository:result,storage:h.source.storage,
      agent:{submissionScope:h.transport.agent.submissionScope,completedResult:async()=>wire.snapshot},
      artifacts:createDisplayAgentArtifactAdapter({allowedOrigins:["https://assets.example"],retentionMs:3600000,fetcher:wire.fetcher}),
      review:{review:async(meta)=>({decision:"allow",sha256:meta.sha256,reviewId:randomUUID(),policyVersion:"synthetic-display-review"})}});
    expect((await publish.publish(h.fence)).status).toBe("completed");
    const original=createPostgresAgentMediaRepository(db),source=await original.source(h.source.userId,h.source.generationId);
    const expired=randomBytes(32).toString("hex"),keep=randomBytes(32).toString("hex");
    const grant=(ttl:number)=>({viewerId:h.source.userId,modelId:null,source,expiresAt:new Date(Date.now()+ttl).toISOString()});
    await original.saveGrant(expired,grant(1000));await original.saveGrant(keep,grant(600000));
    const baseline=createPostgresPrivateCleanupRepository(worker),extra=createPostgresDisplayCleanupRepository(worker);
    expect(await baseline.claimNext("private-test",300)).toBeNull();
    await createPostgresPrivateResultRepository(db).revoke(h.source.userId,h.generationId);
    expect(await extra.claimNext("display-test",300)).toBeNull();
    await db.query("select pg_sleep(greatest(0,extract(epoch from (max(eligible_at)-clock_timestamp())))+0.1) from ai_display_cleanup_sources where generation_id=$1",[h.generationId]);
    expect(await createPostgresAgentMediaRepository(worker).pruneExpiredGrants()).toBe(1);
    expect(await createPostgresAgentMediaRepository(worker).pruneExpiredGrants()).toBe(0);
    await expect(original.authorizeGrant(keep)).resolves.toMatchObject({viewerId:h.source.userId});
    expect(await createPostgresDesignerReferenceRepository(worker).prune()).toBe(0);
    expect(await createPostgresTryOnSourceGrantRepository(worker).pruneExpired()).toBe(0);
    expect(await createPostgresWearableSourceGrantRepository(worker).pruneExpired()).toBe(0);
    const claims=await Promise.all([baseline.claimNext("private-a",300),baseline.claimNext("private-b",300)]);
    expect(claims.filter(Boolean)).toHaveLength(1);const lease=claims.find(x=>x!==null)!;
    expect(lease.generationId).toBe(h.generationId);
    await expect(baseline.assertClaim({...lease,token:randomUUID()})).rejects.toThrow();
    await expect(baseline.assertClaim({...lease,storageIdentity:"s3-v1:"+"f".repeat(64)})).rejects.toThrow();
    await baseline.assertClaim(lease);
    const removed=await h.source.storage.remove(lease.objectKey,signal(),lease.storageIdentity);expect(removed.outcome).toBe("absence_observed");
    await baseline.finish(lease,"absence_observed");
    await expect(baseline.finish(lease,"absence_observed")).rejects.toMatchObject({code:"AI_PRIVATE_CLEANUP_LEASE_INVALID"});
    expect((await createPrivateCleanupService(extra,h.source.storage).processNext("extra-test",300))?.outcome).toBe("absence_observed");
    expect(await extra.claimNext("extra-test",300)).toBeNull();expect(h.source.object.objects.has("/synthetic-ai-private/"+source.objectKey)).toBe(true);
    const rows=await db.query("select kind,state from ido_agent_asset_cleanup.result_jobs where generation_id=$1 order by kind",[h.generationId]);
    expect(rows.rows).toEqual([{kind:"display",state:"absence_observed"},{kind:"primary",state:"absence_observed"}]);
  },150000);
  it("prunes expired try-on, wearable and designer reference grants and keeps each owner's live grant",async()=>{
    const db=f.db!,h=await agentAppFixture(db);close.push(h.close);
    const shop=randomUUID(),category=randomUUID(),product=randomUUID(),cover="https://catalog.synthetic.invalid/shirt.png";
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Synthetic shop',$3,'merchant','active',now()+interval '1 day')",[shop,h.foreign,shop]);
    await db.query("insert into product_categories(id,name,slug) values($1,'服装',$2)",[category,category]);
    await db.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
      values($1,$2,$3,'Synthetic shirt','服装','active',10,$4,'{"product_type":"shirt"}')`,[product,shop,category,cover]);
    await db.query("insert into product_favorites(user_id,product_id) values($1,$2)",[h.userId,product]);
    const item={id:product,source:"favorite" as const};
    const garment=await db.run(tx=>resolveTryOnSource(tx,h.userId,item)),wearable=await db.run(tx=>resolveWearableSource(tx,h.userId,item));
    const rawTry=createPostgresTryOnSourceGrantRepository(db),rawWear=createPostgresWearableSourceGrantRepository(db);
    const engine={guideConfigured:true,guideProvider:"synthetic",guideModel:"designer-test",guide:async()=>designerGuide()};
    const designer=createDesignerSessionService(db,h.policies.creative,{engine,generationEnabled:true,
      allowance:{id:randomUUID(),maximumCalls:10,dailyUserLimit:10,expiresAt:new Date(Date.now()+3600000).toISOString()}});
    const session=(await designer.create(h.userId,{idempotencyKey:randomUUID(),template:{id:product,productId:product,title:"ignored",productType:"ignored"},attributes:{}})).item;
    await designer.turn(h.userId,session.id,{idempotencyKey:randomUUID(),expectedVersion:1,message:"保留剪裁，改为灰色山脊图案",attributes:{}});
    await designer.runOnce();
    const generation=randomUUID();await designer.generate(h.userId,session.id,{idempotencyKey:generation,expectedVersion:2,expectedPriceVersion:h.policies.creative.priceVersion});
    const references=createPostgresDesignerReferenceRepository(db),source=await references.resolve(h.userId,generation);
    expect(source).toMatchObject({kind:"catalog",productId:product});
    const keep=randomBytes(32).toString("hex"),expired=randomBytes(32).toString("hex");
    for(const [token,deadline] of [[keep,600000],[expired,700]] as const){
      const expiresAt=new Date(Date.now()+deadline).toISOString();
      const common={ownerId:h.userId,source:"favorite" as const,sourceId:product,tokenSha256:token,sha256:safetyHash(safetyPng),contentType:"image/png" as const,expiresAt};
      await rawTry.create({...common,snapshotJson:garment.snapshotJson});await rawWear.create({...common,snapshotJson:wearable.snapshotJson});
      await references.save(token,{owner:h.userId,generationId:generation,source:source!,sha256:common.sha256,byteLength:safetyPng.length,contentType:"image/png",expiresAt,
        urlPrefix:"https://fixture.example/api/ai/designer-reference/content?access_token="});
    }
    await db.query("select pg_sleep(greatest(0,extract(epoch from (expires_at-clock_timestamp())))+0.05) from ai_designer_reference_grants where token_sha256=$1",[expired]);
    const lanes=[()=>createPostgresTryOnSourceGrantRepository(worker).pruneExpired(),()=>createPostgresWearableSourceGrantRepository(worker).pruneExpired(),()=>createPostgresDesignerReferenceRepository(worker).prune()];
    for(const prune of lanes){expect(await prune()).toBe(1);expect(await prune()).toBe(0);}
    await expect(rawTry.authorize(keep)).resolves.toMatchObject({ownerId:h.userId});
    await expect(rawWear.authorize(keep)).resolves.toMatchObject({ownerId:h.userId});expect((await references.find(keep))?.owner).toBe(h.userId);
  },30000);
  it("recompiles the original catalog request and rejects lost product or material rights before generation",async()=>{
    const db=f.db!,scope=creativeScope,price="synthetic-price",provider="synthetic",model="local-dialogue";
    await installAiOperationsSchema(db);await script("install-agent-job-operations");await script("install-designer-worker");await script("install-designer-funding");
    await script("install-designer-admission");await script("install-designer-continuation-input");
    const cat=randomUUID(),product=randomUUID(),shop=randomUUID(),session=randomUUID(),turn=randomUUID(),allowance={id:randomUUID(),maximumCalls:10,dailyUserLimit:10,expiresAt:new Date(Date.now()+600000).toISOString()};
    await db.query("insert into product_categories(id,name,slug) values($1,'测试服装',$2)",[cat,cat]);
    await db.query("insert into stores(id,owner_id,name,slug,store_type,status,qualification_expires_at) values($1,$2,'Fixture shop',$3,'merchant','active',now()+interval '1 day')",[shop,f.peer,shop]);
    await db.query(`insert into products(id,store_id,category_id,name,category,status,base_price,cover_url,catalog_attributes)
      values($1,$2,$3,'T恤','测试服装','active',10,'https://catalog.synthetic.invalid/shirt.png','{"product_type":"shirt"}')`,[product,shop,cat]);
    await db.query("insert into ai_designer_allowances(id,maximum_calls,expires_at,daily_user_limit) values($1,10,$2,10)",[allowance.id,allowance.expiresAt]);
    await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values('dialogue',$1,$2)",[allowance.id,designerFingerprint({provider,model})]);
    await db.query("update ai_operations.settings set enabled=true where singleton");
    const materials=createMaterialRepository(db,"https://fixture.example"),reusable=await materials.reserve(f.buyer,{name:"纹样",contentType:"image/png",byteLength:100,md5:"a".repeat(32)},randomUUID());
    await materials.ready(f.buyer,reusable.id,"c".repeat(64));
    const source=createPostgresDesignerRepository(db,true,true),tasks=createPostgresDesignerRepository(worker,true,true);
    await source.create(f.buyer,captureDesignerCreate({idempotencyKey:session,template:{id:product,productId:product,title:"T恤",productType:"测试服装"},attributes:{}}));
    await source.enqueue(f.buyer,session,captureDesignerTurn({idempotencyKey:turn,expectedVersion:1,message:"设计一件灰色上衣",attributes:{},
      referenceMaterialIds:[reusable.id],generation:{expectedPriceVersion:price}}),allowance,provider,model,scope);
    const claim=await tasks.claim(allowance,provider,model);expect(claim?.id).toBe(turn);await tasks.finish(claim!,designerGuide());
    const intent={id:turn,userId:f.buyer,sessionId:session,version:2,priceVersion:price,scopeHash:scope};
    const compiled=await checkDesignerContinuationInput(db,worker,web,intent);
    expect(compiled.snapshot.referenceCatalog).toEqual({productId:product,storeId:shop,address:"https://catalog.synthetic.invalid/shirt.png"});
    expect(compiled.snapshot.referenceMaterialIds).toEqual([reusable.id]);
    await db.query("update products set brand_rights_current=false where id=$1",[product]);
    await expect(worker.run(tx=>prepareDesignerContinuation(tx,intent))).rejects.toMatchObject({code:"AI_DESIGNER_PRODUCT_UNAVAILABLE"});
    await db.query("update products set brand_rights_current=true where id=$1",[product]);
    await db.query("update creative_materials set state='revoked' where id=$1 and owner_id=$2",[reusable.id,f.buyer]);
    await expect(worker.run(tx=>prepareDesignerContinuation(tx,intent))).rejects.toMatchObject({code:"MATERIAL_NOT_AVAILABLE"});
    const balance=()=>db.query("select available_credits,reserved_credits,lifetime_charged_credits from ai_credit_accounts where user_id=$1",[intent.userId]);
    const before=(await balance()).rows;
    expect(await worker.run(tx=>runDesignerContinuation(tx,{id:turn,user_id:intent.userId,session_id:session},scope,true))).toBe(true);
    expect((await balance()).rows).toEqual(before);
    expect((await db.query("select state,failure_code,task_id from designer_generation.intents where id=$1",[turn])).rows).toEqual([{state:"rejected",failure_code:"AI_DESIGNER_REFERENCE_UNAVAILABLE",task_id:null}]);
    expect((await db.query("select count(*)::int n from ai_credit_reservations where generation_id=$1",[turn])).rows).toEqual([{n:0}]);
    expect((await db.query("select count(*)::int n from ai_generation_jobs where id=$1",[turn])).rows).toEqual([{n:0}]);
    await script("rollback-designer-continuation-input");
  });
  it("checks the authenticated ordinary Web designer creation and reservation against the original HTTP routes",async()=>{
    const db=f.db!,funding=process.env.DESIGNER_TEST_FUNDING_SCHEMA??"experience";
    if(funding!=="0149" && funding!=="experience-inactive" && funding!=="experience")throw Error("Invalid test funding schema");
    const experienceInstalled=funding!=="0149";
    await installAiOperationsSchema(db);
    if(experienceInstalled){await installExperiencePolicySchema(db);await installExperienceRuntime(db);}
    expect((await db.query("select to_regnamespace('ai_experience_runtime') is not null runtime, exists(select from pg_attribute where attrelid='public.ai_generation_jobs'::regclass and attname='billing_failure_policy' and not attisdropped) policy")).rows).toEqual([{runtime:experienceInstalled,policy:experienceInstalled}]);
    await script("install-web-consumer-identity");await script("install-web-read-paths");await script("install-agent-readiness-metadata");
    await installPublicCatalogRuntime(db,f.name,f.webRole);await script("install-designer-consumer-sessions");
    const prior=process.env.WEB_CONSUMER_IDENTITY_SYNC;process.env.WEB_CONSUMER_IDENTITY_SYNC="restricted-v1";
    try{
      const access=createPostgresPlatformSupervisionRepository(web);
      await access.assertAccess(f.buyer);await access.assertAccess(randomUUID());
      for(const status of ["deletion_scheduled","suspended","deletion_executing","deleted"]){
        const actor=randomUUID();
        await db.query("insert into profiles(id,identity_issuer,identity_subject,account_domain,display_name,account_status) values($1,$2,$1::uuid::text,'consumer','synthetic',$3)",[actor,f.issuer,status]);
        if(status==="deletion_scheduled")await access.assertAccess(actor);
        else await expect(access.assertAccess(actor)).rejects.toMatchObject({code:"ACCOUNT_ACCESS_DISABLED"});
      }
      await expect(access.assertAccess(f.managerId)).rejects.toMatchObject({code:"ACCOUNT_ACCESS_DISABLED"});
    }finally{if(prior===undefined)delete process.env.WEB_CONSUMER_IDENTITY_SYNC;else process.env.WEB_CONSUMER_IDENTITY_SYNC=prior;}
    const ownerUrl=new URL(url!);ownerUrl.pathname="/"+f.name;
    const stage=process.env.DESIGNER_WEB_DIAGNOSE_ONLY==="1"?"free":"paid";
    if(stage==="paid"){await script("install-agent-job-operations");await script("install-designer-worker");await script("install-designer-funding");await script("install-designer-admission");await script("install-designer-continuation-input");await script("install-designer-consumer-dialogue");await script("install-designer-consumer-generation");await script("install-designer-consumer-task-read");}
    const result=await checkDesignerWebHttp(db,web,ownerUrl.href,f.webDsn,f.buyer,f.issuer,stage,worker,role,funding);
    if(stage==="paid"){
      const evidence=()=>db.query("select (select count(*)::int from ai_designer_sessions) sessions,(select count(*)::int from ai_designer_turns) turns,(select count(*)::int from ai_operations.calls) reserved,(select count(*)::int from designer_generation.intents) intents");
      const before=(await evidence()).rows;
      await script("rollback-designer-consumer-dialogue");
      expect((await evidence()).rows).toEqual(before);
      expect((await db.query("select to_regprocedure('ido_designer_web.prepare_turn(uuid,uuid,integer,text,uuid[])') is null closed")).rows).toEqual([{closed:true}]);
    }
    console.info(JSON.stringify({designerWeb:{funding,create:result.restricted.create,turn:result.restricted.turn,sql:result.restricted.errors.filter(e=>e.code==="42501").map(e=>({code:e.code,relation:e.message.match(/(?:relation|table|schema) (\w+)/u)?.[1]})),ledger:result.restricted.state,
      comparison:{create:result.baseline.create,turn:result.baseline.turn,ledger:result.baseline.state},receipt:result.receipt,externalCalls:result.externalCalls}}));
  });
  it("removes only the cleanup routines on rollback, preserving source and job records",async()=>{
    const sql="select (select count(*)::int from ai_private_results) originals,(select count(*)::int from ai_private_cleanup_jobs) jobs,(select count(*)::int from ai_agent_company_assets) company";
    const before=(await f.db!.query(sql)).rows;
    await script("rollback-agent-asset-cleanup");expect((await f.db!.query(sql)).rows).toEqual(before);
    await script("install-agent-asset-cleanup");
  });
});
