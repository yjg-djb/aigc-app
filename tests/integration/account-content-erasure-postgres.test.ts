import { installDesignerGenerationSchema } from "../../server/storage/postgres/designer-generation-schema.ts";
import { installDesignerCart } from "../../server/storage/postgres/designer-cart-schema.ts";
import { installDesignerWorkspaceSchema } from "../../server/storage/postgres/designer-workspace-schema.ts";
import { installDesignerOrderInvalidationSchema } from "../../server/storage/postgres/designer-order-invalidation-schema.ts";
import { installContentRecommendationSchema } from "../../server/storage/postgres/content-recommendation-schema.ts";
import { installViewingHistorySchema } from "../../server/storage/postgres/viewing-history-schema.ts";
import { installSavedWorkRetentionSchema } from "../../server/storage/postgres/saved-work-retention-schema.ts";
import { installSavedWorkPurchaseSchema } from "../../server/storage/postgres/saved-work-purchase-schema.ts";
import { installCreativeMaterialSchema } from "../../server/storage/postgres/creative-material-migration.ts";
import { installMaterialProvenanceSchema } from "../../server/storage/postgres/creative-material-provenance.ts";
import { installAccountArtifactErasureSchema } from "../../server/storage/postgres/account-artifact-erasure-schema.ts";
import { installAccountPersonalDataErasure,createPostgresAccountPersonalDataEraser } from "../../server/storage/postgres/account-personal-data-erasure.ts";
import { installAccountPurchaseErasure } from "../../server/storage/postgres/account-purchase-erasure-schema.ts";
import { afterAll,beforeAll,describe,expect,it } from "vitest";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Database } from "../../server/core/database.ts";
import type { AccountErasureClaim } from "../../server/context/account-erasure.ts";
import type { IdentityPrincipal } from "../../server/context/account.ts";
import { generationFingerprint,assessGenerationSafety,generationPriceVersion,generationCredits } from "../../server/context/ai-generation.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { accountErasureSql,createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { createPostgresAiGenerationRepository } from "../../server/storage/postgres/ai-generation-repository.ts";
import { createPostgresAccountHistoryEraser,installAccountHistoryErasure } from "../../server/storage/postgres/account-history-erasure.ts";

import { installOutputReviewSchema } from "../../server/storage/postgres/agent-output-review-schema.ts";
import { installAccountDatabaseErasure,createPostgresAccountDatabaseEraser } from "../../server/storage/postgres/account-database-erasure.ts";
import { databaseOwnerSpec,databaseSourceCatalog } from "../../server/storage/postgres/account-database-erasure-spec.ts";
import { createAccountArtifactErasureService } from "../../server/orchestration/account-artifact-erasure-service.ts";
import { createPostgresAccountArtifactRepository } from "../../server/storage/postgres/account-artifact-erasure-repository.ts";
import { agentAppFixture } from "../fixtures/agent-app-runtime.ts";
import { afterEach } from "vitest";
import { erasureCatalogDigest } from "../../server/storage/postgres/account-erasure-catalog.ts";
import { installAccountContentErasure,createPostgresAccountContentEraser } from "../../server/storage/postgres/account-content-erasure.ts";
import { installContentMutationReceiptSchema,verifyContentMutationReceiptSchema } from "../../server/storage/postgres/content-mutation-receipt-schema.ts";
import { createPostgresContentRepository } from "../../server/storage/postgres/content-community-repository.ts";
import { contentFingerprint } from "../../server/context/content-community.ts";
import { contentErasureCatalog } from "../../server/storage/postgres/account-content-erasure-catalog.ts";
const url=process.env.CONTENT_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!["127.0.0.1","localhost"].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error("ISOLATED_LOCAL_CONTENT_ERASURE_REQUIRED");}
const suite=url?describe:describe.skip,signal=()=>new AbortController().signal;
suite.sequential("public and legacy content erasure",()=>{
 let db:Database,worker:Database;const issuer="https://identity.example.test/realms/ido-consumer";
 // This fixture advances phases only after running the real empty-object eraser; identity is scope-only.
 const root=()=>createPostgresAccountErasureRepository(db,{async verify(){}});
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!,maxConnections:8});await db.query((await readFile("ido-ai-engine/backend/migrations/0001_phase5_knowledge.sql","utf8")).replaceAll("\r\n","\n"));await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql","utf8"));await db.query((await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8")).replaceAll("\r\n","\n"));await db.query(await readFile("ido-ai-engine/backend/migrations/0005_model_invocation_allowances.sql","utf8"));await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installDesignerWorkspaceSchema(db);await installDesignerCart(db);await installDesignerOrderInvalidationSchema(db);
  await installContentRecommendationSchema(db);await installViewingHistorySchema(db);await installSavedWorkRetentionSchema(db);await installSavedWorkPurchaseSchema(db);await installCreativeMaterialSchema(db);await installMaterialProvenanceSchema(db);
  await installOutputReviewSchema(db);await db.query(accountErasureSql);await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");
  await installAccountArtifactErasureSchema(db);await installAccountPersonalDataErasure(db);await installAccountPurchaseErasure(db);await installAccountHistoryErasure(db);
  await installContentMutationReceiptSchema(db);await installAccountContentErasure(db);await installAccountDatabaseErasure(db);
  const login="content_worker_"+randomUUID().replaceAll("-","");await db.query(`create role ${login} login noinherit password 'synthetic-content-worker-only';grant ido_account_content_erasure_worker to ${login}`);
  const conn=new URL(url!);conn.username=login;conn.password="synthetic-content-worker-only";worker=createPostgresDatabase({connectionString:conn.href});
 });
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null where state in ('ready','leased')");});
 afterAll(async()=>{await worker?.close();await db?.close();});
 async function owner(){const id=randomUUID();const p:IdentityPrincipal={accountId:id,issuer,subject:id,email:null,displayName:"Synthetic owner",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};await createPostgresAiGenerationRepository(db).ensurePrincipal(p);return p;}
 async function privateClaim(id:string){const r=await createPostgresAccountRepository(db).requestDeletion(id,randomUUID(),"synthetic-ai-database");await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[r.id]);const c=(await root().claim())!;expect(c.userId).toBe(id);return c;}
 async function dbClaim(id:string){let c=await privateClaim(id);await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;expect(c.nextStep).toBe("database");return c;}

 const eraser=()=>createPostgresAccountContentEraser(worker);
 async function draft(id:string){const input={product_id:null,title:"Synthetic private title",payload:{story:"Synthetic personal story"}};return createPostgresContentRepository(db).saveCreation(id,input,randomUUID(),contentFingerprint(input));}
 async function prepare(id:string){let c=await privateClaim(id);await eraser().capture(c,signal());const files=createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db),{materials:new Map(),privateResults:new Map()});expect((await files.runBatch(c,signal())).complete).toBe(true);await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;return c;}
 it("installs without modifying the immutable content receipt function",async()=>{await installAccountContentErasure(db);await db.run(verifyContentMutationReceiptSchema);});
 it("physically removes owned drafts, publication receipts, comments and follows while preserving another creator",async()=>{
  const p=await owner(),other=await owner();const a=await draft(p.accountId),b=await draft(other.accountId);const aid=String(a.item.id),bid=String(b.item.id);
  const comment=randomUUID(),reply=randomUUID();await db.query("insert into content_comments(id,creation_id,user_id,body,source_event_key) values($1,$2,$3,'Synthetic personal comment','synthetic:'||($1::uuid)::text)",[comment,bid,p.accountId]);await db.query("insert into content_comments(id,creation_id,user_id,parent_id,body,source_event_key) values($1,$2,$3,$4,'Synthetic foreign reply','synthetic:'||($1::uuid)::text)",[reply,bid,other.accountId,comment]);await db.query("insert into content_follows values($1,$2,now())",[other.accountId,p.accountId]);
  const c=await prepare(p.accountId);let result=await eraser().runBatch(c,signal());while(!result.complete)result=await eraser().runBatch(c,signal());expect(result).toMatchObject({complete:true,remainingRows:0});
  expect((await db.query("select id from creation_projects where id=$1",[aid])).rows).toHaveLength(0);expect((await db.query("select source_event_key from content_mutation_receipts.receipts where creation_id=$1",[aid])).rows).toHaveLength(0);expect((await db.query("select body from content_comments where user_id=$1",[p.accountId])).rows).toHaveLength(0);expect((await db.query("select id from creation_projects where id=$1",[bid])).rows).toHaveLength(1);expect((await db.query("select * from content_follows where creator_id=$1",[p.accountId])).rows).toHaveLength(0);expect((await db.query("select body,parent_id from content_comments where id=$1",[reply])).rows).toEqual([{body:"Synthetic foreign reply",parent_id:null}]);
 });
 it("never treats deleting the account metadata as proof for an unmapped historical file",async()=>{
  const p=await owner(),a=await draft(p.accountId);await db.query("insert into creation_assets(id,project_id,asset_type,url) values($1,$2,'image','https://historical-store.example.test/private.jpg')",[randomUUID(),a.item.id]);const c=await privateClaim(p.accountId);await expect(eraser().capture(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_CONTENT_ORIGINAL_FILE_MAPPING_REQUIRED"});expect((await db.query("select id from creation_projects where id=$1",[a.item.id])).rows).toHaveLength(1);
 });
 it("deletes project-scoped legacy prompts and vector knowledge before removing their owner project",async()=>{
  const p=await owner(),a=await draft(p.accountId),project=String(a.item.id),prompt=randomUUID();await db.query("insert into knowledge_items(id,project_id,category,title,content,embedding,created_at,updated_at) values($1,$2,'private','Synthetic','Synthetic personal text',$3,now(),now())",[randomUUID(),project,'['+Array(256).fill(0.01).join(',')+']']);await db.query("insert into prompt_definitions(id,project_id,prompt_key,name,created_at,updated_at) values($1,$2,'private','Synthetic',now(),now())",[prompt,project]);await db.query("insert into prompt_versions(prompt_id,version,template,status,created_at) values($1,1,'Synthetic personal prompt','active',now())",[prompt]);const c=await prepare(p.accountId);expect((await eraser().runBatch(c,signal())).complete).toBe(true);expect((await db.query("select id from knowledge_items where project_id=$1",[project])).rows).toHaveLength(0);expect((await db.query("select prompt_id from prompt_versions where prompt_id=$1",[prompt])).rows).toHaveLength(0);
 });
 it("continues across multiple published projects without erasing the original immutable receipt too early",async()=>{
  const p=await owner(),repo=createPostgresContentRepository(db),ids:string[]=[];
  for(let i=0;i<3;i++){const a=await draft(p.accountId),id=String(a.item.id);ids.push(id);const input={expectedVersion:0,contentKind:"product" as const,title:"Synthetic public title",body:"Synthetic public story",coverAssetRef:null,videoAssetRef:null,relatedProductIds:[]};await repo.publish(p.accountId,id,input,randomUUID(),contentFingerprint({creationId:id,input}),"allow");}
  const c=await prepare(p.accountId);let result=await eraser().runBatch(c,signal());expect(result.complete).toBe(false);let batches=1;while(!result.complete){result=await eraser().runBatch(c,signal());batches++;expect(batches).toBeLessThanOrEqual(3);}expect(batches).toBe(3);expect((await db.query("select source_event_key from content_mutation_receipts.receipts where creation_id=any($1::uuid[])",[ids])).rows).toHaveLength(0);
 });
 it("rejects a forged lease and newly introduced columns before any content removal",async()=>{
  const p=await owner(),a=await draft(p.accountId),c=await prepare(p.accountId);await expect(eraser().runBatch({...c,token:randomUUID()},signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_CONTENT_AUTHORITY_REQUIRED"});
  await db.query("alter table creation_assets add column synthetic_private_extra text");try{await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_CONTENT_CATALOG_CHANGED"});}finally{await db.query("alter table creation_assets drop column synthetic_private_extra");}expect((await db.query("select id from creation_projects where id=$1",[a.item.id])).rows).toHaveLength(1);
 });
 it("blocks late file pointers after capture and grants no direct source DELETE to the worker login",async()=>{
  const p=await owner(),other=await owner(),a=await draft(p.accountId),b=await draft(other.accountId),c=await prepare(p.accountId);
  await expect(db.query("insert into creation_assets(id,project_id,asset_type,url) values($1,$2,'image','https://late.example.test/x.png')",[randomUUID(),a.item.id])).rejects.toThrow("ACCOUNT_ERASURE_CONTENT_OWNER_FROZEN");
  await expect(worker.run(async tx=>{await tx.query("set local role ido_account_content_erasure_worker");await tx.query("delete from creation_projects where id=$1",[b.item.id]);})).rejects.toThrow("permission denied");expect((await db.query("select id from creation_projects where id=$1",[b.item.id])).rows).toHaveLength(1);expect((await eraser().runBatch(c,signal())).complete).toBe(true);
 });
 it("erases vector knowledge owned only through a native runtime project",async()=>{
  const p=await owner(),task=randomUUID(),project=randomUUID(),knowledge=randomUUID();await db.query("insert into agent_runtime_tasks(id,user_id,project_id,task_version,status,snapshot) values($1,$2,$3,1,'failed',$4)",[task,p.accountId,project,{task_id:task,task_version:1,status:"failed",context:{user_id:p.accountId,project_id:project}}]);await db.query("insert into knowledge_items(id,project_id,category,title,content,embedding,created_at,updated_at) values($1,$2,'private','Synthetic','Synthetic native-private text',$3,now(),now())",[knowledge,project,'['+Array(256).fill(0.01).join(',')+']']);
  const c=await prepare(p.accountId);expect((await eraser().runBatch(c,signal())).complete).toBe(true);expect((await db.query("select id from knowledge_items where id=$1",[knowledge])).rows).toHaveLength(0);expect((await db.query("select id from agent_runtime_tasks where id=$1",[task])).rows).toHaveLength(1);
 });
 it("does not label unattributed legacy knowledge as erased",async()=>{
  const p=await owner(),id=randomUUID();await db.query("insert into knowledge_items(id,project_id,category,title,content,embedding,created_at,updated_at) values($1,$2,'private','Synthetic','Synthetic unbound text',$3,now(),now())",[id,randomUUID(),'['+Array(256).fill(0.01).join(',')+']']);try{const c=await privateClaim(p.accountId);await expect(eraser().capture(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_CONTENT_PROJECT_OWNER_UNCONFIRMED"});}finally{await db.query("delete from knowledge_items where id=$1",[id]);}
 });

});
