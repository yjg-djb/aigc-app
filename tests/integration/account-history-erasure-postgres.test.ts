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

const url=process.env.HISTORY_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!["127.0.0.1","localhost"].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error("ISOLATED_LOCAL_HISTORY_DATABASE_REQUIRED");}
const suite=url?describe:describe.skip,signal=()=>new AbortController().signal;
suite.sequential("nonfinancial creation history erasure",()=>{
 let db:Database,worker:Database;
 const issuer="https://identity.example.test/realms/ido-consumer";
 // Scope-only fixture: these phase advances are not image/identity erasure acceptance or production coverage.
 const root=()=>createPostgresAccountErasureRepository(db,{async verify(){}});
 const repo=()=>createPostgresAiGenerationRepository(db);
 async function owner(){const id=randomUUID();const p:IdentityPrincipal={accountId:id,issuer,subject:id,email:null,displayName:"Synthetic owner",avatarUrl:null,role:"consumer",assuranceLevel:"aal1",authenticationMethods:[]};await repo().ensurePrincipal(p);return p;}
 async function seed(p:IdentityPrincipal){
  const input={template:{title:"Synthetic private template",productType:"服装",prompt:"Synthetic private draft"},manufacturingProfile:{material:"cotton"}},key=randomUUID();
  const created=await repo().createDesignSession(p.accountId,input,key,generationFingerprint(input));const id=String(created.session.id??created.session.sessionId);
  const intent={prompt:"Synthetic private requirement",history:[{message:"Synthetic private conversation"}]};
  await repo().updateDesignIntent(p.accountId,id,intent,1,randomUUID(),generationFingerprint({id,intent}));
  await repo().updateDesignStrategies(p.accountId,id,[{id:"synthetic-direction",title:"Synthetic private strategy"}],2,randomUUID(),generationFingerprint({id}),generationFingerprint(intent));
  await repo().recordTemplateUsage(p.accountId,{templateKey:key,templateTitle:"Synthetic template",productType:"服装",sourceType:"recommended",previewUrl:null},randomUUID(),generationFingerprint({key}));
  return {id,key};
 }
 async function claim(p:IdentityPrincipal){const r=await createPostgresAccountRepository(db).requestDeletion(p.accountId,randomUUID(),"synthetic-history");await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[r.id]);
  let c=(await root().claim())!;expect(c?.userId).toBe(p.accountId);await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;expect(c.nextStep).toBe("database");return c;}
 const eraser=()=>createPostgresAccountHistoryEraser(worker);
 async function park(c:AccountErasureClaim){await root().fail(c,"ACCOUNT_ERASURE_SCOPE_UNREVIEWED");}
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!,maxConnections:8});await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql","utf8"));await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installDesignerWorkspaceSchema(db);await installDesignerCart(db);await installDesignerOrderInvalidationSchema(db);
  await installContentRecommendationSchema(db);await installViewingHistorySchema(db);await installSavedWorkRetentionSchema(db);await installSavedWorkPurchaseSchema(db);await installCreativeMaterialSchema(db);await installMaterialProvenanceSchema(db);
  await db.query(accountErasureSql);await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");
  await installAccountArtifactErasureSchema(db);await installAccountPersonalDataErasure(db);await installAccountPurchaseErasure(db);await installAccountHistoryErasure(db);
  const login="history_worker_"+randomUUID().replaceAll("-","");await db.query(`create role ${login} login noinherit password 'synthetic-history-worker-only';grant ido_account_history_erasure_worker to ${login}`);
  const conn=new URL(url!);conn.username=login;conn.password="synthetic-history-worker-only";worker=createPostgresDatabase({connectionString:conn.href});
 });
 afterAll(async()=>{await worker?.close();await db?.close();});
 it("installs explicitly and keeps ordinary immutable guards and main migration receipts",async()=>{
  const p=await owner(),data=await seed(p),before=(await db.query("select * from app_schema_migrations order by id")).rows;
  await installAccountHistoryErasure(db);expect((await db.query("select * from app_schema_migrations order by id")).rows).toEqual(before);
  await expect(db.query("delete from ai_design_intent_receipts where session_id=$1",[data.id])).rejects.toThrow("AI_EVIDENCE_IMMUTABLE");
  await expect(db.query("delete from ai_template_usage where user_id=$1",[p.accountId])).rejects.toThrow("AI_TEMPLATE_USAGE_PROJECTION_DELETE_FORBIDDEN");
 });
 it("deletes actual private intent/strategy copies and their session in child-first order, preserving another owner",async()=>{
  const p=await owner(),other=await owner(),data=await seed(p),theirs=await seed(other),c=await claim(p);
  const result=await eraser().runBatch(c,signal());expect(result).toMatchObject({scope:"nonfinancial-creation-history",complete:true,remainingRows:0,removedRows:6});
  expect((await db.query("select id from ai_design_sessions where id=$1",[data.id])).rows).toEqual([]);
  expect((await db.query("select id from ai_design_sessions where id=$1",[theirs.id])).rows).toHaveLength(1);
  expect((await db.query("select result_intent from ai_design_intent_receipts where user_id=$1",[p.accountId])).rows).toEqual([]);
  expect((await db.query("select result_strategies from ai_design_strategy_receipts where user_id=$1",[p.accountId])).rows).toEqual([]);
  expect((await db.query("select status from account_deletion_requests where id=$1",[c.requestId])).rows[0]?.status).toBe("executing");
  expect(await eraser().runBatch(c,signal())).toEqual(result);await park(c);
 });
 it("composes with the already verified artifact, personal and purchase-source modules",async()=>{
  await installAccountArtifactErasureSchema(db);await installAccountPersonalDataErasure(db);await installAccountPurchaseErasure(db);
  const p=await owner();await seed(p);const c=await claim(p);
  expect((await eraser().runBatch(c,signal())).complete).toBe(true);
  expect((await createPostgresAccountPersonalDataEraser(db).runBatch(c,signal())).complete).toBe(true);
  expect((await db.query("select status from account_deletion_requests where id=$1",[c.requestId])).rows[0]?.status).toBe("executing");await park(c);
 });
 it("uses a bounded batch and resumes without duplicate accounting",async()=>{
  const p=await owner();for(let i=0;i<65;i++){const key=randomUUID();await repo().recordTemplateUsage(p.accountId,{templateKey:key,templateTitle:"Synthetic",productType:"服装",sourceType:"recommended",previewUrl:null},randomUUID(),generationFingerprint({key}));}
  const c=await claim(p),first=await eraser().runBatch(c,signal());expect(first).toMatchObject({complete:false,removedRows:100,remainingRows:30});
  const last=await eraser().runBatch(c,signal());expect(last).toMatchObject({complete:true,removedRows:130,remainingRows:0});await park(c);
 });
 it("rolls back earlier deletes on interruption",async()=>{
  const p=await owner();await seed(p);const c=await claim(p),controller=new AbortController();
  const wrapped:Database={query:worker.query.bind(worker),close:async()=>{},health:worker.health.bind(worker),run:op=>worker.run(tx=>op({query:async<Row extends object=Record<string,unknown>>(s:string,args?:readonly unknown[])=>{const r=await tx.query<Row>(s,args);if(s.startsWith("delete from public.ai_design_intent_receipts"))controller.abort();return r;}}))};
  await expect(createPostgresAccountHistoryEraser(wrapped).runBatch(c,controller.signal)).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_ABORTED"});
  expect((await db.query("select result_intent from ai_design_intent_receipts where user_id=$1",[p.accountId])).rows).toHaveLength(1);
  expect((await db.query("select * from account_erasure.history_batches where request_id=$1",[c.requestId])).rows).toEqual([]);
  expect((await eraser().runBatch(c,signal())).complete).toBe(true);await park(c);
 });
 it("refuses a still-active generation before erasing any private history",async()=>{
  const p=await owner();await seed(p);const input={title:"Synthetic scene",prompt:"Synthetic private prompt",productType:"服装"};
  await repo().getBudget(p.accountId,"scene","synthetic","synthetic-v1");
  const admission={id:randomUUID(),kind:"scene" as const,prompt:"Synthetic scene",input,fingerprint:generationFingerprint(input),priceVersion:generationPriceVersion("scene"),
   estimatedCredits:generationCredits("scene"),provider:"synthetic",model:"synthetic-v1",mode:"live" as const,safety:assessGenerationSafety(input)};
  const active=await repo().admit(p.accountId,admission);expect(active.job.status).toBe("queued");const c=await claim(p);
  await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_ACTIVE_GENERATION"});
  expect((await db.query("select result_intent from ai_design_intent_receipts where user_id=$1",[p.accountId])).rows).toHaveLength(1);
  expect((await db.query("select * from account_erasure.history_batches where request_id=$1",[c.requestId])).rows).toEqual([]);await park(c);
 });
 it("keeps shared safety-event immutability even if a maintenance role is accidentally given extra table permission",async()=>{
  const p=await owner();await repo().recordSafety(p.accountId,null,"product_generation","preflight",assessGenerationSafety({prompt:"Synthetic safe input"}));
  const c=await claim(p);
  expect((await db.query<{allowed:boolean}>("select has_table_privilege('ido_account_history_erasure_worker','ai_generation_safety_events','DELETE') allowed")).rows[0]?.allowed).toBe(false);
  await db.query("grant select,delete on ai_generation_safety_events to ido_account_history_erasure_worker");
  try{await expect(worker.run(async tx=>{
   await tx.query("set local role ido_account_history_erasure_worker");await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
   await tx.query("delete from ai_generation_safety_events where user_id=$1",[p.accountId]);
  })).rejects.toThrow("AI_EVIDENCE_IMMUTABLE");}finally{await db.query("revoke select,delete on ai_generation_safety_events from ido_account_history_erasure_worker");}
  expect((await db.query("select id from ai_generation_safety_events where user_id=$1",[p.accountId])).rows).toHaveLength(1);await park(c);
 });
 it("rejects wrong identity, phase and expired lease before deleting history",async()=>{
  const p=await owner();await seed(p);const c=await claim(p);
  await expect(eraser().runBatch({...c,nextStep:"private_data"},signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_CLAIM_INVALID"});
  await expect(eraser().runBatch({...c,identity:{...c.identity,subject:randomUUID()}},signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_AUTHORITY_REQUIRED"});
  await db.query("update account_erasure.jobs set lease_until=now()-interval '1 second' where request_id=$1",[c.requestId]);
  await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_AUTHORITY_REQUIRED"});
  expect((await db.query("select * from ai_design_intent_receipts where user_id=$1",[p.accountId])).rows).toHaveLength(1);
  await db.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null where request_id=$1",[c.requestId]);
 });
 it("rejects unknown references, new fields and altered guard functions before mutation",async()=>{
  const p=await owner(),data=await seed(p),c=await claim(p);
  await db.query("create table history_test_hold(id uuid references ai_design_sessions(id))");
  try{await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_CATALOG_CHANGED"});}finally{await db.query("drop table history_test_hold");}
  await db.query("alter table ai_design_intent_receipts add column history_test_private text");
  try{await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_CATALOG_CHANGED"});}finally{await db.query("alter table ai_design_intent_receipts drop column history_test_private");}
  const definition=(await db.query<{d:string}>("select pg_get_functiondef('account_erasure.history_preflight(uuid)'::regprocedure) d")).rows[0]!.d;
  await db.query("create or replace function account_erasure.history_preflight(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin raise exception 'SYNTHETIC_UNVERIFIED_CODE_EXECUTED';end$$");
  try{await expect(eraser().runBatch(c,signal())).rejects.toMatchObject({code:"ACCOUNT_ERASURE_HISTORY_SCHEMA_CHANGED"});}finally{await db.query(definition);}
  expect((await db.query("select id from ai_design_sessions where id=$1",[data.id])).rows).toHaveLength(1);await park(c);
 });
 it("freezes late history writes and does not grant ordinary API deletion authority",async()=>{
  const p=await owner(),data=await seed(p),c=await claim(p);
  await expect(repo().recordTemplateUsage(p.accountId,{templateKey:randomUUID(),templateTitle:"Late private copy",productType:"服装",sourceType:"recommended",previewUrl:null},randomUUID(),generationFingerprint({late:true}))).rejects.toThrow("ACCOUNT_ERASURE_HISTORY_OWNER_FROZEN");
  const login="history_api_"+randomUUID().replaceAll("-","");await db.query(`create role ${login} login password 'synthetic-history-api-only';grant usage on schema public to ${login};grant select,delete on ai_design_intent_receipts to ${login}`);
  const conn=new URL(url!);conn.username=login;conn.password="synthetic-history-api-only";const api=createPostgresDatabase({connectionString:conn.href});
  try{
   await expect(api.run(tx=>tx.query("set local role ido_account_history_erasure_worker"))).rejects.toThrow("permission denied");
   await expect(api.run(async tx=>{await tx.query("select set_config('app.account_id',$1,true)",[p.accountId]);await tx.query("delete from ai_design_intent_receipts where session_id=$1",[data.id]);})).rejects.toThrow("AI_EVIDENCE_IMMUTABLE");
  }finally{await api.close();await park(c);}
 });
});
