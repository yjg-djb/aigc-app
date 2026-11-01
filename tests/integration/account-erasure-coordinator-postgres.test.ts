import {beforeAll,afterAll,afterEach,describe,it,expect} from "vitest";
import {randomUUID,createHash} from "node:crypto";
import type {Database} from "../../server/core/database.ts";
import type {AccountErasureJournal} from "../../server/storage/account-erasure-journal.ts";
import {createPostgresDatabase} from "../../server/storage/postgres/database.ts";
import {createPostgresAccountRepository} from "../../server/storage/postgres/account-repository.ts";
import {createPostgresAccountErasureCoordinator,installAccountErasureCoordinator} from "../../server/storage/postgres/account-erasure-coordinator.ts";
import {createAccountErasureRuntime} from "../../server/orchestration/account-erasure-runtime.ts";
import {installAccountErasureRuntimeFixture} from "../fixtures/account-erasure-runtime-install.ts";
const url=process.env.COORDINATOR_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_ERASURE_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,sig=()=>new AbortController().signal,issuer='https://identity.example.test/realms/ido-consumer';
suite.sequential('concrete deletion coordinator with real PostgreSQL capabilities',()=>{
 let db:Database,worker:Database;
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!,maxConnections:8});await installAccountErasureRuntimeFixture(db);
  const login='coordinator_worker_'+randomUUID().replaceAll('-','');await db.query(`create role ${login} login noinherit password 'synthetic-coordinator-worker-only';grant ido_account_erasure_coordinator,ido_account_erasure_worker,ido_account_object_plan_worker,ido_account_purchase_erasure_worker,ido_account_retention_expiry_worker,ido_account_history_erasure_worker,ido_account_personal_erasure_worker,ido_account_content_erasure_worker,ido_account_database_erasure_worker,ido_account_auxiliary_erasure_worker,ido_account_security_retention_worker to ${login}`);
  const c=new URL(url!);c.username=login;c.password='synthetic-coordinator-worker-only';worker=createPostgresDatabase({connectionString:c.href,maxConnections:3});
 });
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null,error_code='ACCOUNT_ERASURE_SYNTHETIC_PARKED' where state in('ready','leased')");});
 afterAll(async()=>{await worker?.close();await db?.close();});
 async function owner(){const id=randomUUID();await createPostgresAccountRepository(db).ensureIdentity({accountId:id,issuer,subject:id,email:'synthetic@example.test',displayName:'Synthetic person',avatarUrl:null,role:'consumer',assuranceLevel:'aal1',authenticationMethods:[]});return id;}
 async function schedule(id:string){const d=await createPostgresAccountRepository(db).requestDeletion(id,randomUUID(),'synthetic-coordinator');await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[d.id]);return d.id;}
 it('installs idempotently after object enumeration without source DML grants',async()=>{await installAccountErasureCoordinator(db);for(const statement of ['delete from profiles','update account_erasure.jobs set error_code=null','select email from profiles'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_erasure_coordinator');await tx.query(statement);})).rejects.toMatchObject({code:'42501'});});
 it('rejects forged claims, premature phase advance and unreviewed retry',async()=>{
  const id=await owner();await schedule(id);const r=createPostgresAccountErasureCoordinator(worker),c=(await r.claim())!;expect(c.userId).toBe(id);
  await expect(r.assertClaim({...c,identity:{...c.identity,subject:randomUUID()}})).rejects.toMatchObject({code:'ACCOUNT_ERASURE_COORDINATOR_CLAIM_INVALID'});
  await expect(r.advance(c)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_INDEPENDENT_PLAN_REQUIRED'});
  await r.fail(c,'ACCOUNT_ERASURE_SYNTHETIC_SOURCE_HOLD');await expect(r.requeue(c.requestId,'ACCOUNT_ERASURE_OTHER_HOLD','a'.repeat(64))).rejects.toMatchObject({code:'ACCOUNT_ERASURE_COORDINATOR_REVIEW_REQUIRED'});
  await r.requeue(c.requestId,'ACCOUNT_ERASURE_SYNTHETIC_SOURCE_HOLD','a'.repeat(64));const next=(await r.claim())!;expect(next.nextStep).toBe('private_data');expect(next.token).not.toBe(c.token);
 });
 it('finishes all real DB stages, removes the exact identity and seals only after final commit',async()=>{
  const id=await owner(),other=await owner(),request=await schedule(id);
  await db.query("insert into notifications(user_id,type,title,body) values($1,'system','Synthetic','Private preview'),($2,'system','Other','Preserved')",[id,other]);
  // Journal protocol double for this DB integration only. Real Linux permissions, encryption,
  // fsync, crash locks and restore-window integrity have a separate native filesystem suite.
  let accepted=false,sealed=false,completed=false,identityCalls=0,completionAttempts=0;
  const journal:AccountErasureJournal={async accept(w){expect(w).toMatchObject({userId:id,requestId:request,identity:{issuer,subject:id}});accepted=true;},async complete(w){expect(accepted&&sealed).toBe(true);expect((await db.query('select account_status,identity_subject from profiles where id=$1',[w.userId])).rows[0]).toMatchObject({account_status:'deleted',identity_subject:null});if(completionAttempts++===0)throw Error('SYNTHETIC_LOST_INDEPENDENT_SEAL');completed=true;},async objectPlanState(){return {sealed,pageCount:0};},async pendingObjectPage(){throw Error('EMPTY_PLAN');},async appendObjectPage(){throw Error('EMPTY_PLAN');},async sealObjectPlan(_,n){expect(n).toBe(0);sealed=true;},async objectPlan(){if(!sealed)throw Error('PLAN_NOT_SEALED');return {pageCount:0,sha256:createHash('sha256').update('synthetic-empty-plan').digest('hex')};},async objectPage(){throw Error('EMPTY_PLAN');},async restoreWork(){return [{userId:id,requestId:request,identity:{issuer,subject:id},state:completed?'completed':'accepted'}];},async prune(){return 0;},close(){}};
  const runtime=createAccountErasureRuntime({database:worker,journal,identity:{async erase(i){expect(accepted&&sealed).toBe(true);expect(i).toEqual({issuer,subject:id});identityCalls++;return {outcome:'absence_observed'};}},stores:{photos:new Map(),materials:new Map(),privateResults:new Map()}});
  expect((await runtime.runOnce(sig())).account).toMatchObject({status:'step_completed',step:'private_data'});
  expect((await runtime.runOnce(sig())).account).toMatchObject({status:'step_completed',step:'identity'});
  expect(await runtime.repairCompletionRecords(new Date().toISOString(),sig())).toMatchObject({repaired:0,pendingRequests:1,admissionOpened:false});
  expect((await runtime.runOnce(sig())).account).toMatchObject({status:'completion_record_pending',step:'database'});
  expect(completed).toBe(false);
  expect(await runtime.repairCompletionRecords(new Date().toISOString(),sig())).toMatchObject({repaired:1,pendingRequests:0,admissionOpened:false});
  expect(completed).toBe(true);expect(identityCalls).toBe(1);
  expect((await db.query('select status from account_deletion_requests where id=$1',[request])).rows[0]?.status).toBe('completed');
  expect((await db.query('select 1 from notifications where user_id=$1',[id])).rowCount).toBe(0);expect((await db.query('select 1 from notifications where user_id=$1',[other])).rowCount).toBe(1);
  expect((await db.query('select summary from account_security_events where user_id=$1',[id])).rows.every(r=>JSON.stringify(r.summary)==='{"accountErased":true}')).toBe(true);
 });
 it('detects a source column grant change before a new claim or profile freeze',async()=>{
  const id=await owner();await schedule(id);await db.query('grant select(email) on profiles to ido_account_erasure_coordinator');
  try{await expect(createPostgresAccountErasureCoordinator(worker).claim()).rejects.toMatchObject({code:'ACCOUNT_ERASURE_COORDINATOR_SCHEMA_CHANGED'});expect((await db.query('select account_status from profiles where id=$1',[id])).rows[0]?.account_status).toBe('deletion_scheduled');}
  finally{await db.query('revoke select(email) on profiles from ido_account_erasure_coordinator');}
 });
});
