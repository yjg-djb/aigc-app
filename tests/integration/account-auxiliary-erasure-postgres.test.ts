import { installAccountErasureObjectPlan,createPostgresAccountErasureObjectPlan,erasureObjectCursor } from "../../server/storage/postgres/account-erasure-object-plan.ts";
import { installAccountPhotoErasureSchema } from "../../server/storage/postgres/account-photo-erasure-schema.ts";
import { createPostgresTryOnPersonMediaRepository } from "../../server/storage/postgres/try-on-person-media-repository.ts";
import { createPostgresSafetyReviewJournal } from "../../server/storage/postgres/agent-safety-review-repository.ts";
import { createTryOnPersonMediaService } from "../../server/orchestration/try-on-person-media-service.ts";
import { personPhotoHash,type PersonPhotoReview } from "../../server/context/try-on-person-media.ts";
import { syntheticPrivateS3 } from "../fixtures/private-result-s3.ts";
import { safetyPng } from "../fixtures/agent-safety-review.ts";
import { createPostgresAccountTradeRetentionRepository } from "../../server/storage/postgres/account-trade-retention-repository.ts";
import { createAccountTradeRetentionService } from "../../server/orchestration/account-trade-retention-service.ts";
import { verifyPurchaseAuthority } from "../../server/storage/postgres/account-purchase-erasure-schema.ts";
import { installAccountAuxiliaryErasure,createPostgresAccountAuxiliaryEraser } from "../../server/storage/postgres/account-auxiliary-erasure.ts";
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
const url=process.env.AUXILIARY_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!["127.0.0.1","localhost"].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error("ISOLATED_LOCAL_CONTENT_ERASURE_REQUIRED");}
const suite=url?describe:describe.skip,signal=()=>new AbortController().signal;
suite.sequential("notification and historical copy erasure",()=>{
 let db:Database,worker:Database;const issuer="https://identity.example.test/realms/ido-consumer";
 // This fixture advances phases only after running the real empty-object eraser; identity is scope-only.
 const root=()=>createPostgresAccountErasureRepository(db,{async verify(){}});
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!,maxConnections:8});await db.query((await readFile("ido-ai-engine/backend/migrations/0001_phase5_knowledge.sql","utf8")).replaceAll("\r\n","\n"));await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql","utf8"));await db.query((await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8")).replaceAll("\r\n","\n"));await db.query(await readFile("ido-ai-engine/backend/migrations/0005_model_invocation_allowances.sql","utf8"));await applyPostgresMigrations(db,designerOrderIntentsMigrations);await installDesignerGenerationSchema(db);await installDesignerWorkspaceSchema(db);await installDesignerCart(db);await installDesignerOrderInvalidationSchema(db);
  await installContentRecommendationSchema(db);await installViewingHistorySchema(db);await installSavedWorkRetentionSchema(db);await installSavedWorkPurchaseSchema(db);await installCreativeMaterialSchema(db);await installMaterialProvenanceSchema(db);
  await installOutputReviewSchema(db);await db.query(accountErasureSql);await db.query("do $$begin if not exists(select 1 from pg_roles where rolname='ido_account_erasure_worker') then create role ido_account_erasure_worker nologin;end if;end $$");
  await installAccountArtifactErasureSchema(db);await installAccountPersonalDataErasure(db);await installAccountPurchaseErasure(db);await installAccountHistoryErasure(db);
  await installContentMutationReceiptSchema(db);await installAccountContentErasure(db);await installAccountDatabaseErasure(db);await installAccountAuxiliaryErasure(db);await installAccountPhotoErasureSchema(db);await installAccountErasureObjectPlan(db);
  const login="content_worker_"+randomUUID().replaceAll("-","");await db.query(`create role ${login} login noinherit password 'synthetic-content-worker-only';grant ido_account_content_erasure_worker,ido_account_auxiliary_erasure_worker,ido_account_personal_erasure_worker,ido_account_database_erasure_worker,ido_account_purchase_erasure_worker,ido_account_object_plan_worker to ${login}`);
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
 const auxiliary=()=>createPostgresAccountAuxiliaryEraser(worker);
 async function fullPrepare(id:string){let c=await privateClaim(id);await auxiliary().capture(c,signal());await eraser().capture(c,signal());
  expect((await createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db),{materials:new Map(),privateResults:new Map()}).runBatch(c,signal())).complete).toBe(true);
  await root().advance(c);c=(await root().claim())!;await root().advance(c);return (await root().claim())!;
 }
 async function imported(rows:{source:string;id:string;payload:object}[]){const run=randomUUID();await db.query("insert into legacy_import_runs(id,source,source_manifest_sha256,started_at,status,row_counts,storage_counts) values($1,'synthetic','"+'a'.repeat(64)+"',now(),'completed','{}','{}')",[run]);for(const row of rows)await db.query("insert into legacy_import_records(run_id,source_table,source_id,payload) values($1,$2,$3,$4)",[run,row.source,row.id,row.payload]);return run;}
 async function notice(recipient:string,actor:string,body:string){const id=randomUUID();await db.query("insert into notifications(id,user_id,type,title,body,data) values($1,$2,'content_comment','Synthetic',$3,$4)",[id,recipient,body,{actor_id:actor}]);return id;}
 async function outbox(recipient:string,actor:string,status='pending'){const id=randomUUID();await db.query("insert into commerce_outbox(id,event_key,event_type,aggregate_type,aggregate_id,user_id,payload,status,lease_owner,lease_until) values($1,$2,'notification.content','content',$1,$3,$4,$5,case when $5='processing' then 'synthetic-worker' else null end,case when $5='processing' then now()-interval '1 day' else null end)",[id,'synthetic:'+id,recipient,{type:'content_comment',title:'Synthetic',body:'Synthetic private preview',data:{actor_id:actor}},status]);return id;}
 it('installs alongside all previous domains without widening a source table write grant',async()=>{await installAccountAuxiliaryErasure(db);await installAccountPersonalDataErasure(db);await installAccountContentErasure(db);await installAccountDatabaseErasure(db);});
 it('removes own identity archives and other recipients private comment previews, preserving unrelated records',async()=>{
  const p=await owner(),other=await owner(),third=await owner(),a=await draft(p.accountId);
  const ownNotice=await notice(p.accountId,other.accountId,'Synthetic received'),actorNotice=await notice(other.accountId,p.accountId,'Synthetic personal comment'),foreignNotice=await notice(other.accountId,third.accountId,'Synthetic foreign');
  const ownOutbox=await outbox(other.accountId,p.accountId),foreignOutbox=await outbox(other.accountId,third.accountId);
  const run=await imported([{source:'auth.users',id:p.accountId,payload:{id:p.accountId,email:'private@synthetic.test'}},{source:'creation_assets',id:randomUUID(),payload:{project_id:a.item.id,metadata:{private:'synthetic'}}},{source:'auth.users',id:other.accountId,payload:{id:other.accountId,email:'other@synthetic.test'}}]);
  const c=await fullPrepare(p.accountId);expect((await auxiliary().runBatch(c,signal())).complete).toBe(true);
  expect((await db.query('select id from notifications where id=any($1::uuid[])',[[ownNotice,actorNotice]])).rows).toHaveLength(0);
  expect((await db.query('select id from notifications where id=$1',[foreignNotice])).rows).toHaveLength(1);
  expect((await db.query('select id from commerce_outbox where id=$1',[ownOutbox])).rows).toHaveLength(0);expect((await db.query('select id from commerce_outbox where id=$1',[foreignOutbox])).rows).toHaveLength(1);
  expect((await db.query('select source_id from legacy_import_records where run_id=$1',[run])).rows).toEqual([{source_id:other.accountId}]);
  // The composed worker's newly granted profile read must not invalidate another module's authority.
  expect((await createPostgresAccountPersonalDataEraser(worker).runBatch(c,signal())).complete).toBe(true);
  expect((await eraser().runBatch(c,signal())).complete).toBe(true);
 });
 it('uses bounded batches and removes only unsubmitted expired checkout events before their parent',async()=>{
  const p=await owner(),key=randomUUID();await db.query("insert into checkout_order_submission_intents(user_id,idempotency_key,session_binding_id,status,request_fingerprint) values($1,$2,$3,'expired',$4)",[p.accountId,key,randomUUID(),'b'.repeat(64)]);await db.query("insert into checkout_order_submission_intent_events(user_id,idempotency_key,event_type) values($1,$2,'expired')",[p.accountId,key]);
  await expect(db.query('delete from checkout_order_submission_intent_events where user_id=$1',[p.accountId])).rejects.toThrow();
  for(let i=0;i<105;i++)await notice(p.accountId,p.accountId,'Synthetic batch '+i);
  const c=await fullPrepare(p.accountId);const first=await auxiliary().runBatch(c,signal());expect(first.complete).toBe(false);expect(first.remainingRows).toBe(7);
  expect((await auxiliary().runBatch(c,signal())).complete).toBe(true);expect((await db.query('select user_id from checkout_order_submission_intents where user_id=$1',[p.accountId])).rows).toHaveLength(0);
 });
 it('refuses unknown historical file sources before any deletion',async()=>{
  const p=await owner(),run=await imported([{source:'auth.users',id:p.accountId,payload:{id:p.accountId,avatar_url:'https://old-unverified-bucket.example.test/private.jpg'}}]);
  const c=await privateClaim(p.accountId);await expect(auxiliary().capture(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_HISTORICAL_FILE_RECONCILIATION_REQUIRED'});
  expect((await db.query('select source_id from legacy_import_records where run_id=$1',[run])).rows).toHaveLength(1);
 });
 it('does not equate an expired processing lease with a stopped notification writer',async()=>{
  const p=await owner(),other=await owner(),id=await outbox(other.accountId,p.accountId,'processing');await db.query("update commerce_outbox set lease_until=now()-interval '1 day' where id=$1",[id]);
  const c=await privateClaim(p.accountId);await expect(auxiliary().capture(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_WRITER_UNCONFIRMED'});expect((await db.query('select id from commerce_outbox where id=$1',[id])).rows).toHaveLength(1);
 });
 it('blocks delayed actor projections into somebody else inbox after the account is frozen',async()=>{
  const p=await owner(),other=await owner();await privateClaim(p.accountId);
  await expect(notice(other.accountId,p.accountId,'Synthetic late private comment')).rejects.toThrow('ACCOUNT_ERASURE_PERSONAL_OWNER_FROZEN');
  await expect(outbox(other.accountId,p.accountId)).rejects.toThrow('ACCOUNT_ERASURE_AUXILIARY_OWNER_FROZEN');
 });
 it('rejects a forged lease and unknown columns without losing the captured source',async()=>{
  const p=await owner(),other=await owner(),id=await notice(other.accountId,p.accountId,'Synthetic protected');const c=await fullPrepare(p.accountId);
  await expect(auxiliary().runBatch({...c,token:randomUUID()},signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_CAPTURE_REQUIRED'});
  await db.query('alter table commerce_outbox add column synthetic_private_extra text');try{await expect(auxiliary().runBatch(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_CATALOG_CHANGED'});}finally{await db.query('alter table commerce_outbox drop column synthetic_private_extra');}
  expect((await db.query('select id from notifications where id=$1',[id])).rows).toHaveLength(1);
 });
 it('keeps a prepared checkout recoverable and rejects direct worker deletion outside the fixed purge',async()=>{
  const p=await owner(),key=randomUUID();await db.query("insert into checkout_order_submission_intents(user_id,idempotency_key,session_binding_id,status,request_fingerprint) values($1,$2,$3,'prepared',$4)",[p.accountId,key,randomUUID(),'c'.repeat(64)]);
  const c=await privateClaim(p.accountId);await expect(auxiliary().capture(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_CHECKOUT_UNSETTLED'});
  await expect(worker.run(async tx=>{await tx.query('set local role ido_account_auxiliary_erasure_worker');await tx.query('delete from checkout_order_submission_intents where user_id=$1',[p.accountId]);})).rejects.toThrow('permission denied');
 });
 it('rejects widened worker write privileges before deleting any captured private preview',async()=>{
  const p=await owner(),other=await owner(),id=await notice(other.accountId,p.accountId,'Synthetic permission sentinel'),c=await fullPrepare(p.accountId);
  await db.query('grant delete on public.notifications to ido_account_auxiliary_erasure_worker');
  try{await expect(auxiliary().runBatch(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_SCHEMA_CHANGED'});}finally{await db.query('revoke delete on public.notifications from ido_account_auxiliary_erasure_worker');}
  expect((await db.query('select id from notifications where id=$1',[id])).rows).toHaveLength(1);
 });
 it('still detects an unsafe personal-worker capability while allowing unrelated module grants',async()=>{
  await db.query('grant update(display_name) on public.profiles to ido_account_personal_erasure_worker');
  try{await expect(installAccountPersonalDataErasure(db)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PERSONAL_SCHEMA_CHANGED'});}finally{await db.query('revoke update(display_name) on public.profiles from ido_account_personal_erasure_worker');}
  await installAccountPersonalDataErasure(db);
 });
 it('runs the AI business preflight before any private file operation and validates the lease in that phase',async()=>{
  const p=await owner(),c=await privateClaim(p.accountId),ai=createPostgresAccountDatabaseEraser(worker);
  await expect(ai.preflight(c,signal())).resolves.toBeUndefined();
  await expect(ai.preflight({...c,token:randomUUID()},signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED'});
  await expect(ai.preflight({...c,identity:{...c.identity,subject:randomUUID()}},signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED'});
  expect((await db.query('select account_status from profiles where id=$1',[p.accountId])).rows).toEqual([{account_status:'deletion_executing'}]);
 });
 it('permits re-entry of a captured frozen pointer set without creating a different snapshot',async()=>{
  const p=await owner();await draft(p.accountId);const c=await privateClaim(p.accountId);await eraser().capture(c,signal());
  const before=(await db.query('select pointers_sha256,captured_at from account_erasure.content_batches where request_id=$1',[c.requestId])).rows;
  await eraser().capture(c,signal());expect((await db.query('select pointers_sha256,captured_at from account_erasure.content_batches where request_id=$1',[c.requestId])).rows).toEqual(before);
 });

 it('allows settled ordinary orders only after exact trade review and restricted contacts, without native IO',async()=>{
  const p=await owner(),order=randomUUID(),key=randomUUID();
  await db.query(`insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,address_snapshot,note,cancelled_at)
   values($1::uuid,$1::text,$2::uuid,'cancelled','unpaid',10,10,$3,repeat('a',64),'{"name":"Synthetic recipient","phone":"19900000001"}','Synthetic note',now()-interval '1 day')`,[order,p.accountId,key]);
  const c=await privateClaim(p.accountId),trade=createAccountTradeRetentionService(createPostgresAccountTradeRetentionRepository(worker),new Map());
  await expect(auxiliary().capture(c,signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUXILIARY_TRANSACTION_RETENTION_REQUIRED'});
  const plan=await trade.prepare(c,signal());expect(plan.planReady).toBe(true);expect(plan.retainedOrders).toBe(1);expect(plan.complete).toBe(false);
  expect((await db.query('select note from orders where id=$1',[order])).rows[0]?.note).toBe('Synthetic note');
  await createPostgresAccountDatabaseEraser(worker).preflight(c,signal());await auxiliary().capture(c,signal());await eraser().capture(c,signal());
  expect((await trade.runBatch(c,signal())).complete).toBe(true);
  expect((await db.query('select note,total,address_snapshot from orders where id=$1',[order])).rows[0]).toMatchObject({note:'',total:'10.00'});
  expect((await db.query('select privacy_payload from account_erasure.purchase_retained_orders where owner_id=$1',[p.accountId])).rows[0]?.privacy_payload).toMatchObject({note:'Synthetic note'});
  expect((await createAccountArtifactErasureService(createPostgresAccountArtifactRepository(db),{materials:new Map(),privateResults:new Map()}).runBatch(c,signal())).complete).toBe(true);
  await root().advance(c);let next=(await root().claim())!;await root().advance(next);next=(await root().claim())!;
  expect((await auxiliary().runBatch(next,signal())).complete).toBe(true);
  expect((await db.query('select id from orders where id=$1',[order])).rows).toHaveLength(1);
 });
 it('shares only verified purchase checksums with sibling roles, never retained contact payloads',async()=>{
  for(const role of ['ido_account_database_erasure_worker','ido_account_auxiliary_erasure_worker']){
   await worker.run(async tx=>{await tx.query(`set local role ${role};set local search_path=public,pg_catalog`);await verifyPurchaseAuthority(tx);});
   await expect(worker.run(async tx=>{await tx.query(`set local role ${role}`);await tx.query('select privacy_payload from account_erasure.purchase_retained_orders');})).rejects.toThrow('permission denied');
  }
  await db.run(async tx=>{await tx.query('create or replace function public.account_purchase_erasure_metadata() returns table(version integer,checksum text,authority text) language sql stable security definer set search_path=pg_catalog,account_erasure as $x$select version,checksum,authority from account_erasure.purchase_schema$x$');
   await tx.query('set local role ido_account_database_erasure_worker');await expect(verifyPurchaseAuthority(tx)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_PURCHASE_METADATA_GUARD_CHANGED'});
   throw new Error('ROLLBACK_SYNTHETIC_TAMPER');
  }).catch(e=>{expect(e.message).toBe('ROLLBACK_SYNTHETIC_TAMPER');});
  await installAccountPurchaseErasure(db);
 });

 it('enumerates the entire owned photo plan in bounded pages without reading bytes or another owner',async()=>{
  const p=await owner(),foreign=await owner(),store=syntheticPrivateS3(2000),photos=createPostgresTryOnPersonMediaRepository(db),journal=createPostgresSafetyReviewJournal(db);
  try{
   const review:PersonPhotoReview={scopeHash:personPhotoHash(p.accountId),policyVersion:'synthetic-v1',async reviewPersonal(input){const lease=await journal.claim(input,100),decision={sha256:input.sha256,policyVersion:input.policyVersion,decision:'allow' as const,reviewId:'synthetic-'+randomUUID()};await journal.complete(input,lease.token,decision);return decision;}};
   const service=createTryOnPersonMediaService(photos,store.storage,review,{retentionMs:86400000,uploadTtlMs:300000,consentVersion:'synthetic-consent-v1'});
   for(let i=0;i<101;i++)await service.begin(p.accountId,{idempotencyKey:randomUUID(),sha256:personPhotoHash(safetyPng),byteLength:safetyPng.length,contentType:'image/png',consent:{accepted:true,version:'synthetic-consent-v1',purpose:'personal_try_on'}});
   await service.begin(foreign.accountId,{idempotencyKey:randomUUID(),sha256:personPhotoHash(safetyPng),byteLength:safetyPng.length,contentType:'image/png',consent:{accepted:true,version:'synthetic-consent-v1',purpose:'personal_try_on'}});
   const c=await privateClaim(p.accountId),repo=createPostgresAccountErasureObjectPlan(worker);let after='',total=0,pages=0;
   for(;;){const rows=await repo.page(c,after,signal());if(!rows.length)break;expect(rows.length).toBeLessThanOrEqual(100);expect(rows.every(o=>o.objectKey.includes(p.accountId)&&!o.objectKey.includes(foreign.accountId))).toBe(true);total+=rows.length;pages++;after=erasureObjectCursor(rows[rows.length-1]!);}
   expect(total).toBe(202);expect(pages).toBe(3);expect((await db.query('select count(*)::int n from ai_personal_try_on_media where owner_id=$1',[p.accountId])).rows[0]?.n).toBe(101);
   await expect(repo.page({...c,token:randomUUID()},'',signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_OBJECT_PLAN_AUTHORITY_REQUIRED'});
   await expect(worker.run(async tx=>{await tx.query('set local role ido_account_object_plan_worker');await tx.query('select source_json from ai_personal_try_on_media');})).rejects.toThrow('permission denied');
  }finally{store.storage.close();}
 });
 it('rejects widened snapshot-worker privileges before invoking its security-definer source enumerator',async()=>{
  const p=await owner(),c=await privateClaim(p.accountId),repo=createPostgresAccountErasureObjectPlan(worker);
  await db.query('grant delete on public.ai_personal_try_on_media to ido_account_object_plan_worker');
  try{await expect(repo.page(c,'',signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_OBJECT_PLAN_SCHEMA_CHANGED'});}finally{await db.query('revoke delete on public.ai_personal_try_on_media from ido_account_object_plan_worker');}
  expect(await repo.page(c,'',signal())).toEqual([]);
  await db.query('grant update(email) on public.profiles to ido_account_object_plan_worker');
  try{await expect(repo.page(c,'',signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_OBJECT_PLAN_SCHEMA_CHANGED'});}finally{await db.query('revoke update(email) on public.profiles from ido_account_object_plan_worker');}
  await db.query('alter table account_erasure.object_plan_schema add column synthetic_private_probe text');
  try{await expect(repo.page(c,'',signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_OBJECT_PLAN_SCHEMA_CHANGED'});}finally{await db.query('alter table account_erasure.object_plan_schema drop column synthetic_private_probe');}
  expect(await repo.page(c,'',signal())).toEqual([]);
 });

});
