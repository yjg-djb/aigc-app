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
const url=process.env.DATABASE_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!["127.0.0.1","localhost"].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error("ISOLATED_LOCAL_DATABASE_ERASURE_REQUIRED");}
const suite=url?describe:describe.skip,signal=()=>new AbortController().signal;
suite.sequential("remaining AI database erasure",()=>{
 let db:Database,worker:Database;const fixtures:Awaited<ReturnType<typeof agentAppFixture>>[]=[];
 const issuer="https://identity.example.test/realms/ido-consumer";
 // Scope-only fixture; no claim of production coverage or provider deletion.
 const root=()=>createPostgresAccountErasureRepository(db,{async verify(){}});
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!,maxConnections:8});await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql","utf8"));await db.query((await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8")).replaceAll("\r\n","\n"));await db.query(await readFile("ido-ai-engine/backend/migrations/0005_model_invocation_allowances.sql","utf8"));await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installDesignerWorkspaceSchema(db);await installDesignerCart(db);await installDesignerOrderInvalidationSchema(db);
  await installContentRecommendationSchema(db);await installViewingHistorySchema(db);await installSavedWorkRetentionSchema(db);await installSavedWorkPurchaseSchema(db);await installCreativeMaterialSchema(db);await installMaterialProvenanceSchema(db);
  await installOutputReviewSchema(db);await db.query(accountErasureSql);await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");
  await installAccountArtifactErasureSchema(db);await installAccountPersonalDataErasure(db);await installAccountPurchaseErasure(db);await installAccountHistoryErasure(db);
  await installAccountDatabaseErasure(db);
  const login="database_worker_"+randomUUID().replaceAll("-","");await db.query(`create role ${login} login noinherit password 'synthetic-database-worker-only';grant ido_account_database_erasure_worker to ${login}`);
  const conn=new URL(url!);conn.username=login;conn.password="synthetic-database-worker-only";worker=createPostgresDatabase({connectionString:conn.href});
 });
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null where state in ('ready','leased')");});
 afterAll(async()=>{for(const h of fixtures)await h.close();await worker?.close();await db?.close();});
 async function owner(){const id=randomUUID();const p:IdentityPrincipal={accountId:id,issuer,subject:id,email:null,displayName:"Synthetic owner",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};await createPostgresAiGenerationRepository(db).ensurePrincipal(p);return p;}
 async function privateClaim(id:string){const r=await createPostgresAccountRepository(db).requestDeletion(id,randomUUID(),"synthetic-ai-database");await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[r.id]);const c=(await root().claim())!;expect(c.userId).toBe(id);return c;}
 async function dbClaim(id:string){let c=await privateClaim(id);await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;expect(c.nextStep).toBe("database");return c;}
 async function runtimeRows(id:string,count=1){
  const tasks:string[]=[];for(let n=0;n<count;n++){const task=randomUUID(),project=randomUUID();tasks.push(task);await db.query("insert into agent_runtime_tasks(id,user_id,project_id,task_version,status,snapshot,trace_sequence) values($1,$2,$3,1,'failed',$4,1)",[task,id,project,{task_id:task,task_version:1,status:"failed",context:{user_id:id,project_id:project},privatePrompt:"Synthetic personal conversation"}]);await db.query("insert into agent_runtime_task_traces values($1,1,$2)",[task,{sequence:1,privatePrompt:"Synthetic personal trace"}]);}return tasks;
 }
 const eraser=()=>createPostgresAccountDatabaseEraser(worker);
 it("installs explicitly without changing ordinary immutable functions",async()=>{
  await installAccountDatabaseErasure(db);await installAccountHistoryErasure(db);await installSavedWorkRetentionSchema(db);
  expect(databaseOwnerSpec).toHaveLength(41);
 });
 it("erases real runtime snapshots and traces through the restricted login, preserving a different owner",async()=>{
  const p=await owner(),other=await owner();await runtimeRows(p.accountId,2);const theirs=await runtimeRows(other.accountId);const c=await dbClaim(p.accountId);
  const result=await eraser().runBatch(c,signal());expect(result).toMatchObject({complete:true,removedRows:4,remainingRows:0});expect(await eraser().runBatch(c,signal())).toEqual(result);
  expect((await db.query("select id from agent_runtime_tasks where user_id=$1",[p.accountId])).rows).toHaveLength(0);expect((await db.query("select task_id from agent_runtime_task_traces where task_id=$1",[theirs[0]])).rows).toHaveLength(1);
  expect((await db.query("select status from account_deletion_requests where id=$1",[c.requestId])).rows[0]?.status).toBe("executing");
 });
 it("uses bounded child-first batches and resumes with exact accounting",async()=>{
  const p=await owner();await runtimeRows(p.accountId,65);const c=await dbClaim(p.accountId);
  expect(await eraser().runBatch(c,signal())).toMatchObject({complete:false,removedRows:100,remainingRows:30});expect(await eraser().runBatch(c,signal())).toMatchObject({complete:true,removedRows:130,remainingRows:0});
 });
 it("rejects forged request, identity, phase and expired lease before deleting",async()=>{
  const p=await owner();await runtimeRows(p.accountId);const c=await dbClaim(p.accountId);
  for(const changed of [{...c,token:randomUUID()},{...c,requestId:randomUUID()},{...c,identity:{...c.identity,subject:randomUUID()}},{...c,nextStep:"private_data" as const}])await expect(eraser().runBatch(changed,signal())).rejects.toThrow();
  await db.query("update account_erasure.jobs set lease_until=now()-interval '1 second' where request_id=$1",[c.requestId]);await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED"});expect((await db.query("select id from agent_runtime_tasks where user_id=$1",[p.accountId])).rows).toHaveLength(1);
 });
 it("refuses in-flight runtime work and keeps all snapshots",async()=>{
  const p=await owner(),task=randomUUID(),project=randomUUID();await db.query("insert into agent_runtime_tasks(id,user_id,project_id,task_version,status,snapshot) values($1,$2,$3,1,'running',$4)",[task,p.accountId,project,{task_id:task,task_version:1,status:"running",context:{user_id:p.accountId,project_id:project}}]);const c=await dbClaim(p.accountId);
  await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_DATABASE_WRITERS_UNCONFIRMED"});expect((await db.query("select id from agent_runtime_tasks where user_id=$1",[p.accountId])).rows).toHaveLength(1);
 });
 it("rejects unknown foreign keys and altered erasure guards before mutation",async()=>{
  const p=await owner();await runtimeRows(p.accountId);const c=await dbClaim(p.accountId);
  await db.query("create table public.synthetic_new_ai_reference(id uuid references public.agent_runtime_tasks(id))");await expect(eraser().runBatch(c,signal())).rejects.toThrow();await db.query("drop table public.synthetic_new_ai_reference");
  await db.run(async tx=>{const source=(await tx.query<{d:string}>("select pg_get_functiondef('account_erasure.database_guard_write()'::regprocedure) d")).rows[0]!.d;await tx.query(source.replace("declare owners uuid[];target uuid;state text;begin","declare owners uuid[];target uuid;state text;begin raise exception 'synthetic drift';"));const bound:Database={query:(s,p)=>tx.query(s,p),run:work=>work(tx),health:()=>db.health(),close:async()=>{}};await expect(createPostgresAccountDatabaseEraser(bound).runBatch(c,signal())).rejects.toThrow();await tx.query("reset role");await tx.query(source);});
  expect((await db.query("select id from agent_runtime_tasks where user_id=$1",[p.accountId])).rows).toHaveLength(1);
 });
 it("rolls back already dispatched deletes when the task is interrupted",async()=>{
  const p=await owner();await runtimeRows(p.accountId,2);const c=await dbClaim(p.accountId),controller=new AbortController();let attempted=false;
  const interrupted:Database={query:(s,p)=>db.query(s,p),run:work=>db.run(tx=>work({query:async<Row extends object>(s:string,p?:readonly unknown[])=>{const r=await tx.query<Row>(s,p);if(s.startsWith("delete from ")){attempted=true;controller.abort();}return r;}})),health:()=>db.health(),close:async()=>{}};
  await expect(createPostgresAccountDatabaseEraser(interrupted).runBatch(c,controller.signal)).rejects.toThrow();expect(attempted).toBe(true);
  expect((await db.query("select id from agent_runtime_tasks where user_id=$1",[p.accountId])).rows).toHaveLength(2);expect((await db.query("select task_id from agent_runtime_task_traces where task_id in(select id from agent_runtime_tasks where user_id=$1)",[p.accountId])).rows).toHaveLength(2);
 });
 it("rejects unproved original files without deleting their metadata",async()=>{
  const h=await agentAppFixture(db,300,"hold_for_review_v1",issuer);fixtures.push(h);const created=await h.runtime().service.create(h.userId,"creative",h.createInput());await h.runtime().scheduler.runOnce();expect((await h.runtime().service.get(h.userId,created.item.id)).state).toBe("completed");const c=await dbClaim(h.userId);
  await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_DATABASE_FILE_PROOFS_REQUIRED"});expect(h.object.objects.size).toBeGreaterThan(0);expect((await db.query("select user_id from ai_private_results where user_id=$1",[h.userId])).rows).toHaveLength(1);
 });
 it("requires actual image absence, then erases the real creative, confirmation and display graph",async()=>{
  const h=await agentAppFixture(db,300,"hold_for_review_v1",issuer);fixtures.push(h);const created=await h.runtime().service.create(h.userId,"creative",h.createInput());await h.runtime().scheduler.runOnce();const task=await h.runtime().service.get(h.userId,created.item.id);expect(task.state).toBe("completed");const conf=await h.runtime().service.confirm(h.userId,task.id,{...task.design!,idempotencyKey:randomUUID()});
  const input={idempotencyKey:randomUUID(),expectedPriceVersion:h.policies.display.priceVersion,input:{projectId:h.projectId,modelId:randomUUID(),selection:{confirmationId:conf.confirmationId,sourceTaskId:task.design!.taskId,sourceTaskVersion:task.design!.taskVersion,identityFingerprintSha256:task.design!.identitySha256,outputs:["model_display","scene","poster"],scene:"Synthetic scene"}}};const response=await h.request("/api/ai/agent-tasks/display",input);expect(response.status,await response.clone().text()).toBe(202);await h.runtime().scheduler.runOnce();expect((await h.runtime().service.get(h.userId,input.idempotencyKey)).assets).toHaveLength(3);
  let c=await privateClaim(h.userId);const artifact=createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db),{materials:new Map(),privateResults:new Map([[h.object.storage.storageIdentity!,h.object.storage]])});let progress=await artifact.runBatch(c,signal());if(!progress.complete)progress=await artifact.runBatch(c,signal());expect(progress.complete).toBe(false);const due=(await db.query<{due:Date}>("select max(next_at) due from account_erasure.artifact_objects where request_id=$1",[c.requestId])).rows[0]!.due.toISOString();
  await root().defer(c,due);await new Promise(resolve=>setTimeout(resolve,Math.max(0,Date.parse(due)-Date.now())+100));c=(await root().claim())!;progress=await artifact.runBatch(c,signal());if(!progress.complete)progress=await artifact.runBatch(c,signal());expect(progress.complete).toBe(true);
  await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;
  expect((await createPostgresAccountHistoryEraser(db).runBatch(c,signal())).complete).toBe(true);expect((await createPostgresAccountPersonalDataEraser(db).runBatch(c,signal())).complete).toBe(true);
  let final=await eraser().runBatch(c,signal());while(!final.complete)final=await eraser().runBatch(c,signal());expect(final.remainingRows).toBe(0);expect(final.removedRows).toBeGreaterThan(20);
  for(const name of ["ai_generation_jobs","ai_agent_app_tasks","ai_agent_submissions","ai_design_confirmations","ai_private_results","ai_display_publications","ai_credit_reservations"])expect((await db.query(`select user_id from ${name} where user_id=$1`,[h.userId])).rows).toHaveLength(0);
  expect(h.object.objects.size).toBe(0);
 },330000);

});
