import {beforeAll,afterAll,afterEach,describe,it,expect} from "vitest";
import {randomUUID,createHash} from "node:crypto";
import type {Database} from "../../server/core/database.ts";
import type {AccountErasureJournal} from "../../server/storage/account-erasure-journal.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresAccountRepository} from "../../server/storage/postgres/account-repository.ts";
import {createPostgresAccountErasureCoordinator,installAccountErasureCoordinator} from "../../server/storage/postgres/account-erasure-coordinator.ts";
import {createAccountErasureRuntime} from "../../server/orchestration/account-erasure-runtime.ts";
import {installAccountErasureRuntimeFixture} from "../fixtures/account-erasure-runtime-install.ts";
import {createPostgresAccountOperationalRetention,retiredSafetyCalls} from "../../server/storage/postgres/account-operational-retention.ts";
import {createPostgresSafetyReviewJournal} from "../../server/storage/postgres/agent-safety-review-repository.ts";
import {createDesignerSessionService} from "../../server/candidates/designer-session-service.ts";
import {captureAgentAppPolicy} from "../../server/context/agent-app-task.ts";
import {designerFingerprint} from "../../server/context/designer-session.ts";
import {designerGuide} from "../fixtures/designer-guide.ts";
import {createMaterialRepository} from "../../server/storage/postgres/creative-material-repository.ts";
const url=process.env.COORDINATOR_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_ERASURE_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,sig=()=>new AbortController().signal,issuer='https://identity.example.test/realms/ido-consumer';
suite.sequential('concrete deletion coordinator with real PostgreSQL capabilities',()=>{
 let db:Database,worker:Database,legacyAudit:Database;
 let completedOwner:{id:string;request:string};
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!,maxConnections:8});const installed=await installAccountErasureRuntimeFixture(db);
  const legacyConnection=new URL(url!);legacyConnection.username=installed.legacyAuditLogin;legacyConnection.password='synthetic-legacy-audit-only';legacyAudit=createPostgresDatabase({connectionString:legacyConnection.href});
  const login='coordinator_worker_'+randomUUID().replaceAll('-','');await db.query(`create role ${login} login noinherit password 'synthetic-coordinator-worker-only';grant ido_account_erasure_coordinator,ido_account_erasure_worker,ido_account_object_plan_worker,ido_account_purchase_erasure_worker,ido_account_retention_expiry_worker,ido_account_history_erasure_worker,ido_account_personal_erasure_worker,ido_account_content_erasure_worker,ido_account_database_erasure_worker,ido_account_auxiliary_erasure_worker,ido_account_security_retention_worker,ido_account_operational_retention_worker to ${login}`);
  const c=new URL(url!);c.username=login;c.password='synthetic-coordinator-worker-only';worker=createPostgresDatabase({connectionString:c.href,maxConnections:3});
 });
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null,error_code='ACCOUNT_ERASURE_SYNTHETIC_PARKED' where state in('ready','leased')");});
 afterAll(async()=>{await worker?.close();await legacyAudit?.close();await db?.close();});
 async function owner(){const id=randomUUID();await createPostgresAccountRepository(db).ensureIdentity({accountId:id,issuer,subject:id,email:'synthetic@example.test',displayName:'Synthetic person',avatarUrl:null,role:'consumer',assuranceLevel:'aal1',authenticationMethods:[]});return id;}
 async function schedule(id:string){const d=await createPostgresAccountRepository(db).requestDeletion(id,randomUUID(),'synthetic-coordinator');await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[d.id]);return d.id;}
 it('installs idempotently after object enumeration without source DML grants',async()=>{await installAccountErasureCoordinator(db);for(const statement of ['delete from profiles','update account_erasure.jobs set error_code=null','select email from profiles'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_erasure_coordinator');await tx.query(statement);})).rejects.toMatchObject({code:'42501'});});
 it('does not let the photo/file role reopen a profile or read contact email',async()=>{for(const statement of ["update profiles set account_status='active'",'select email from profiles'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_erasure_worker');await tx.query(statement);})).rejects.toMatchObject({code:'42501'});});
 it('rejects forged claims, premature phase advance and unreviewed retry',async()=>{
  const id=await owner();await schedule(id);const r=createPostgresAccountErasureCoordinator(worker),c=(await r.claim())!;expect(c.userId).toBe(id);
  await expect(r.assertClaim({...c,identity:{...c.identity,subject:randomUUID()}})).rejects.toMatchObject({code:'ACCOUNT_ERASURE_COORDINATOR_CLAIM_INVALID'});
  await expect(r.advance(c)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_INDEPENDENT_PLAN_REQUIRED'});
  await r.fail(c,'ACCOUNT_ERASURE_SYNTHETIC_SOURCE_HOLD');await expect(r.requeue(c.requestId,'ACCOUNT_ERASURE_OTHER_HOLD','a'.repeat(64))).rejects.toMatchObject({code:'ACCOUNT_ERASURE_COORDINATOR_REVIEW_REQUIRED'});
  await r.requeue(c.requestId,'ACCOUNT_ERASURE_SYNTHETIC_SOURCE_HOLD','a'.repeat(64));const next=(await r.claim())!;expect(next.nextStep).toBe('private_data');expect(next.token).not.toBe(c.token);
 });
 it('freezes a late store-owner conflict and resumes the same phase after an evidenced ownership transfer',async()=>{
  const id=await owner(),nextOwner=await owner(),request=await schedule(id),store=randomUUID(),r=createPostgresAccountErasureCoordinator(worker);
  await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2,'Synthetic late store',$1::text,'creator','draft')",[store,id]);
  expect(await r.claim()).toBeNull();expect((await db.query('select account_status from profiles where id=$1',[id])).rows[0]?.account_status).toBe('deletion_executing');
  expect((await db.query('select error_code,state from account_erasure.jobs where request_id=$1',[request])).rows[0]).toEqual({error_code:'ACCOUNT_ERASURE_MANAGEMENT_TRANSFER_REQUIRED',state:'attention_required'});
  await db.query('update stores set owner_id=$2 where id=$1',[store,nextOwner]);await r.requeue(request,'ACCOUNT_ERASURE_MANAGEMENT_TRANSFER_REQUIRED','b'.repeat(64));
  const claim=(await r.claim())!;expect(claim).toMatchObject({requestId:request,userId:id,nextStep:'private_data'});await r.preflight(claim,sig());
 });
 it('finishes all real DB stages, removes the exact identity and seals only after final commit',async()=>{
  const id=await owner(),other=await owner(),scope='synthetic-'+randomUUID(),turn=randomUUID();
  const policy=captureAgentAppPolicy({scopeHash:createHash('sha256').update(scope).digest('hex'),provider:'creative-agent',model:'synthetic',priceVersion:'synthetic-v1',credits:1,dispatchTtlSeconds:300,undeliveredPolicy:'hold_for_review_v1'});
  await db.query("insert into ai_designer_allowances(id,maximum_calls,daily_user_limit,used_calls,expires_at) values($1,1,1,0,now()+interval '1 day')",[scope]);
  await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values('dialogue',$1,$2)",[scope,designerFingerprint({provider:'synthetic',model:'audit-test'})]);await db.query('update ai_operations.settings set enabled=true');
  const service=createDesignerSessionService(db,policy,{engine:{guideConfigured:true,guideProvider:'synthetic',guideModel:'audit-test',guide:async()=>designerGuide()},allowance:{id:scope,maximumCalls:1,dailyUserLimit:1,expiresAt:new Date(Date.now()+86400000).toISOString()},generationEnabled:true,operationsEnabled:true});
  const session=(await service.create(id,{idempotencyKey:randomUUID(),template:{id:'test',title:'Synthetic jacket',productType:'服装'},attributes:{}})).item;
  await service.turn(id,session.id,{idempotencyKey:turn,expectedVersion:1,message:'Synthetic private description',attributes:{}});await service.runOnce();
  const request=await schedule(id);
  await db.query("insert into notifications(user_id,type,title,body) values($1,'system','Synthetic','Private preview'),($2,'system','Other','Preserved')",[id,other]);
  // Journal protocol double for this DB integration only. Real Linux permissions, encryption,
  // fsync, crash locks and restore-window integrity have a separate native filesystem suite.
  let accepted=false,sealed=false,completed=false,identityCalls=0,completionAttempts=0;
  const journal:AccountErasureJournal={async accept(w){expect(w).toMatchObject({userId:id,requestId:request,identity:{issuer,subject:id}});accepted=true;},async complete(w){expect(accepted&&sealed).toBe(true);expect((await db.query('select account_status,identity_subject from profiles where id=$1',[w.userId])).rows[0]).toMatchObject({account_status:'deleted',identity_subject:null});if(completionAttempts++===0)throw Error('SYNTHETIC_LOST_INDEPENDENT_SEAL');completed=true;},async objectPlanState(){return {sealed,pageCount:0};},async pendingObjectPage(){throw Error('EMPTY_PLAN');},async appendObjectPage(){throw Error('EMPTY_PLAN');},async sealObjectPlan(_,n){expect(n).toBe(0);sealed=true;},async objectPlan(){if(!sealed)throw Error('PLAN_NOT_SEALED');return {pageCount:0,sha256:createHash('sha256').update('synthetic-empty-plan').digest('hex')};},async objectPage(){throw Error('EMPTY_PLAN');},async restoreWork(){return [{userId:id,requestId:request,identity:{issuer,subject:id},state:completed?'completed':'accepted'}];},async prune(){return 0;},close(){}};
  const runtime=createAccountErasureRuntime({database:worker,journal,identity:{async erase(i){expect(accepted&&sealed).toBe(true);expect(i).toEqual({issuer,subject:id});identityCalls++;return {outcome:'absence_observed'};}},stores:{photos:new Map(),materials:new Map(),privateResults:new Map()}});
  expect((await runtime.runOnce(sig())).account).toMatchObject({status:'step_completed',step:'private_data'});
  expect((await db.query('select capability from account_erasure.operational_calls where request_id=$1',[request])).rows).toEqual([{capability:'dialogue'}]);
  expect((await runtime.runOnce(sig())).account).toMatchObject({status:'step_completed',step:'identity'});
  expect(await runtime.repairCompletionRecords(new Date().toISOString(),sig())).toMatchObject({repaired:0,pendingRequests:1,admissionOpened:false});
  expect((await runtime.runOnce(sig())).account).toMatchObject({status:'completion_record_pending',step:'database'});
  expect(completed).toBe(false);
  expect(await runtime.repairCompletionRecords(new Date().toISOString(),sig())).toMatchObject({repaired:1,pendingRequests:0,admissionOpened:false});
  expect(completed).toBe(true);expect(identityCalls).toBe(1);
  expect((await db.query('select status from account_deletion_requests where id=$1',[request])).rows[0]?.status).toBe('completed');
  expect((await db.query('select 1 from notifications where user_id=$1',[id])).rowCount).toBe(0);expect((await db.query('select 1 from notifications where user_id=$1',[other])).rowCount).toBe(1);
  expect((await db.query('select summary from account_security_events where user_id=$1',[id])).rows.every(r=>JSON.stringify(r.summary)==='{"accountErased":true}')).toBe(true);
  completedOwner={id,request};
 });
 // The following rows are explicitly synthetic, already-aged audit fixtures for the
 // retention domain. The real capture path above uses the real designer service/reserve.
 // No production identity, provider call, clock override or disabled trigger is used.
 async function audit(ageMonths=7,state:'completed'|'uncertain'='completed'){
  const scope=createHash('sha256').update(randomUUID()).digest('hex'),data=createHash('sha256').update(randomUUID()).digest('hex'),sha=createHash('sha256').update(randomUUID()).digest('hex');
  await db.query('insert into ai_agent_safety_budgets(scope_hash,max_calls) values($1,1)',[scope]);
  await db.query("insert into ai_agent_safety_reviews(data_id,scope_hash,input_sha256,sha256,purpose,policy_version,dispatch_token,state,decision,review_id,created_at,completed_at) values($1,$2,$3,$4,'asset','synthetic-audit-only',$5,$6,case when $6='completed' then 'allow' else null end,case when $6='completed' then $7 else null end,clock_timestamp()-make_interval(months=>$8),case when $6='completed' then clock_timestamp()-make_interval(months=>$8) else null end)",[data,scope,'a'.repeat(64),sha,randomUUID(),state,'synthetic-'+randomUUID(),ageMonths]);
  await db.query('insert into account_erasure.operational_reviews select $1,$2,r.data_id,account_erasure.operational_review_hash(r) from ai_agent_safety_reviews r where data_id=$3',[completedOwner.request,completedOwner.id,data]);
  await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256,acceptance_data_id) values('review',$1,$1,$2) on conflict(capability) do update set scope=excluded.scope,policy_sha256=excluded.policy_sha256,acceptance_data_id=excluded.acceptance_data_id",[scope,createHash('sha256').update(randomUUID()).digest('hex')]);
  await db.query("insert into ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,reserved_at,settings_version) values('review',$1,$2,$3,$3,date_trunc('month',clock_timestamp()-make_interval(months=>$4))::date,clock_timestamp()-make_interval(months=>$4),1)",[data,'a'.repeat(64),scope,ageMonths]);
  await db.query("insert into account_erasure.operational_calls select $1,$2,c.capability,account_erasure.operational_intent_digest(c.intent),account_erasure.operational_call_hash(c) from ai_operations.calls c where capability='review' and intent=$3",[completedOwner.request,completedOwner.id,data]);
  return {scope,data,sha};
 }
 it('removes confirmed, unreferenced, aged audits and keeps the short allowance consumed',async()=>{
  const a=await audit();expect(await createPostgresAccountOperationalRetention(worker).prune(sig())).toMatchObject({reviewsRemoved:1,callsRemoved:1});
  expect((await db.query('select 1 from ai_agent_safety_reviews where data_id=$1',[a.data])).rowCount).toBe(0);expect((await db.query("select 1 from ai_operations.calls where capability='review' and intent=$1",[a.data])).rowCount).toBe(0);
  expect((await db.query('select 1 from account_erasure.operational_reviews where data_id=$1',[a.data])).rowCount).toBe(0);expect(await legacyAudit.run(tx=>retiredSafetyCalls(tx,a.scope))).toBe(1);
  await expect(createPostgresSafetyReviewJournal(legacyAudit).claim({dataId:createHash('sha256').update(randomUUID()).digest('hex'),scopeHash:a.scope,inputSha256:'a'.repeat(64),sha256:a.sha,purpose:'asset',policyVersion:'synthetic-audit-only'},1)).rejects.toMatchObject({code:'AI_SAFETY_BUDGET_EXHAUSTED'});
 });
 it('preserves recent/current-month audits and unresolved old outcomes while clearing later eligible rows',async()=>{
  const recent=await audit(0),unknown=await audit(7,'uncertain'),eligible=await audit();const result=await createPostgresAccountOperationalRetention(worker).prune(sig());expect(result).toMatchObject({reviewsRemoved:1,callsRemoved:1,reviewRequired:true});
  for(const a of [recent,unknown])expect((await db.query('select 1 from ai_agent_safety_reviews where data_id=$1',[a.data])).rowCount).toBe(1);expect((await db.query('select 1 from ai_agent_safety_reviews where data_id=$1',[eligible.data])).rowCount).toBe(0);
 });
 it('retains the activation probe and an audit still referenced by another owner material',async()=>{
  const pinned=await audit();await db.query("update ai_operations.bindings set acceptance_data_id=$1 where capability='review'",[pinned.data]);
  const shared=await audit(),foreign=await owner(),material=randomUUID(),storage='oss-v1:'+'b'.repeat(64),repo=createMaterialRepository(db,'https://media.example.test');
  await repo.reserve(foreign,{name:'Synthetic foreign material',contentType:'image/png',byteLength:16,md5:'a'.repeat(32)},material,storage).then(async m=>{await repo.ready(foreign,m.id,shared.sha);});
  // Sharing the digest protects a still-used receipt, but does not make it this
  // other material owner's receipt. There is no exact generation/photo binding.
  expect((await db.query('select data_id from account_erasure.operational_owned_reviews($1)',[foreign])).rows).toEqual([]);
  // audit() updates the synthetic binding; re-pin after the second fixture is created.
  await db.query("update ai_operations.bindings set acceptance_data_id=$1 where capability='review'",[pinned.data]);
  expect(await createPostgresAccountOperationalRetention(worker).prune(sig())).toMatchObject({reviewsRemoved:0,callsRemoved:0,reviewRequired:true});
  for(const a of [pinned,shared])expect((await db.query('select 1 from ai_agent_safety_reviews where data_id=$1',[a.data])).rowCount).toBe(1);
 });
 it('does not give the maintenance role direct source deletion or counter reset privileges',async()=>{
  for(const statement of ['delete from ai_agent_safety_reviews','delete from ai_operations.calls','update account_erasure.operational_safety_spend set retired_calls=0'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_operational_retention_worker');await tx.query(statement);})).rejects.toMatchObject({code:'42501'});
 });
 it('refuses a mismatched call instead of silently omitting it from deletion coverage',async()=>{
  const id=await owner(),scope='legacy-'+randomUUID(),turn=randomUUID();
  const policy=captureAgentAppPolicy({scopeHash:createHash('sha256').update(scope).digest('hex'),provider:'creative-agent',model:'synthetic',priceVersion:'synthetic-v1',credits:1,dispatchTtlSeconds:300,undeliveredPolicy:'hold_for_review_v1'});
  const service=createDesignerSessionService(db,policy,{engine:{guideConfigured:true,guideProvider:'synthetic',guideModel:'legacy-test',guide:async()=>designerGuide()},allowance:{id:scope,maximumCalls:1,dailyUserLimit:1,expiresAt:new Date(Date.now()+86400000).toISOString()},generationEnabled:true,operationsEnabled:false});
  const session=(await service.create(id,{idempotencyKey:randomUUID(),template:{id:'test',title:'Synthetic jacket',productType:'服装'},attributes:{}})).item;
  await service.turn(id,session.id,{idempotencyKey:turn,expectedVersion:1,message:'Synthetic legacy description',attributes:{}});await service.runOnce();
  // An independently inserted operations row has the same intent but wrong original
  // scope/fingerprint. Neither ordinary receipt guard nor DELETE guard is disabled.
  await db.query("insert into ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,settings_version) select 'dialogue',$1,$2,scope,policy_sha256,date_trunc('month',clock_timestamp())::date,1 from ai_operations.bindings where capability='dialogue'",[turn,'f'.repeat(64)]);
  const request=await schedule(id),c=(await createPostgresAccountErasureCoordinator(worker).claim())!;expect(c.requestId).toBe(request);
  await expect(createPostgresAccountOperationalRetention(worker).capture(c,sig())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_OPERATIONAL_CALL_BINDING_CHANGED'});
  expect((await db.query('select 1 from account_erasure.operational_batches where request_id=$1',[request])).rowCount).toBe(0);
 });
 it('allows the existing API login to maintain the pure digest index without private table access',async()=>{
  expect((await db.query<{allowed:boolean}>("select has_table_privilege($1,'account_erasure.operational_safety_spend','SELECT') allowed",[(await legacyAudit.query<{name:string}>('select current_user name')).rows[0]!.name])).rows[0]?.allowed).toBe(false);
  await db.query("insert into ai_operations.bindings(capability,scope,policy_sha256) values('image','synthetic-index-permission',$1)",['a'.repeat(64)]);
  expect((await legacyAudit.query("insert into ai_operations.calls(capability,intent,fingerprint,scope,policy_sha256,month,settings_version) values('image',$1,$2,'synthetic-index-permission',$2,date_trunc('month',clock_timestamp())::date,1)",[createHash('sha256').update(randomUUID()).digest('hex'),'a'.repeat(64)])).rowCount).toBe(1);
 });
 it('detects a source column grant change before a new claim or profile freeze',async()=>{
  const id=await owner();await schedule(id);await db.query('grant select(email) on profiles to ido_account_erasure_coordinator');
  try{await expect(createPostgresAccountErasureCoordinator(worker).claim()).rejects.toMatchObject({code:'ACCOUNT_ERASURE_COORDINATOR_SCHEMA_CHANGED'});expect((await db.query('select account_status from profiles where id=$1',[id])).rows[0]?.account_status).toBe('deletion_scheduled');}
  finally{await db.query('revoke select(email) on profiles from ido_account_erasure_coordinator');}
 });
});
