import {beforeAll,afterAll,afterEach,describe,it,expect} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import type {Database} from '../../server/core/database.ts';
import type {AccountErasureJournal} from '../../server/storage/account-erasure-journal.ts';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {createPostgresAccountRepository} from '../../server/storage/postgres/account-repository.ts';
import {createAccountErasureRuntime} from '../../server/orchestration/account-erasure-runtime.ts';
import {createPostgresAccountProofRetention,installAccountProofRetention,sealAccountProofRetention} from '../../server/storage/postgres/account-proof-retention.ts';
import {assertAccountErasureWorkerLogin,accountErasureWorkerCapabilities} from '../../server/storage/postgres/account-erasure-worker-login.ts';
import {installAccountErasureRuntimeFixture} from '../fixtures/account-erasure-runtime-install.ts';
const url=process.env.PROOF_RETENTION_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,sig=()=>new AbortController().signal,issuer='https://identity.example.test/realms/ido-consumer';
suite.sequential('finite account-erasure proof retention with real PostgreSQL',()=>{
 let db:Database,worker:Database,login:string;
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!,maxConnections:5});await installAccountErasureRuntimeFixture(db);login='proof_worker_'+randomUUID().replaceAll('-','');await db.query(`create role ${login} login noinherit password 'synthetic-proof-only';grant ${accountErasureWorkerCapabilities.join(',')} to ${login}`);const c=new URL(url!);c.username=login;c.password='synthetic-proof-only';worker=createPostgresDatabase({connectionString:c.href,maxConnections:2});});
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null,error_code='ACCOUNT_ERASURE_SYNTHETIC_PARKED' where state in('ready','leased')");});
 afterAll(async()=>{await worker?.close();await db?.close();});
 async function deleted(){const id=randomUUID(),request=randomUUID();await createPostgresAccountRepository(db).ensureIdentity({accountId:id,issuer,subject:id,email:'synthetic-proof@example.test',displayName:'Synthetic user',avatarUrl:null,role:'consumer',assuranceLevel:'aal1',authenticationMethods:[]});
 // Explicit historical-request fixture: the separate security-log suite proves its six-
 // month purge. Do not disable that guard or pretend its live timestamps have aged here.
 expect((await db.query('select 1 from account_security_events where user_id=$1',[id])).rows).toEqual([]);
 await db.query("insert into account_deletion_requests(id,user_id,subject_hash,status,requested_at,scheduled_for) values($1,$2,repeat('a',64),'scheduled',now()-interval '8 days',now()-interval '1 second')",[request,id]);await db.query("update profiles set account_status='deletion_scheduled' where id=$1",[id]);
 let sealed=false,prunes=0;const journal:AccountErasureJournal={async accept(){},async complete(){},async objectPlanState(){return {sealed,pageCount:0};},async pendingObjectPage(){throw Error('EMPTY_PLAN');},async appendObjectPage(){throw Error('EMPTY_PLAN');},async sealObjectPlan(){sealed=true;},async objectPlan(){return {pageCount:0,sha256:createHash('sha256').update('synthetic-proof-empty').digest('hex')};},async objectPage(){throw Error('EMPTY_PLAN');},async restoreWork(){return [];},async prune(){prunes++;return 0;},close(){}};
 const r=createAccountErasureRuntime({database:worker,journal,identity:{async erase(){return {outcome:'absence_observed'};}},stores:{photos:new Map(),materials:new Map(),privateResults:new Map()}});
 for(let i=0;i<8;i++){const p=await r.runOnce(sig());expect(p.proofs).not.toHaveProperty('status','attention_required');if(p.account.status==='step_completed'&&p.account.step==='database'){expect(prunes).toBeGreaterThan(0);return {id,request};}if(p.account.status==='attention_required')throw Error(JSON.stringify(p));await db.query("update account_erasure.jobs set next_at=clock_timestamp() where state='ready'");}throw Error('UNFINISHED');}
 it('requires an exact dedicated NOINHERIT login and rejects owner/extra source privileges',async()=>{
 await expect(assertAccountErasureWorkerLogin(worker)).resolves.toBeUndefined();await expect(assertAccountErasureWorkerLogin(db)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_WORKER_LOGIN_UNSAFE'});
 await db.query(`grant select(email) on public.profiles to ${login}`);try{await expect(assertAccountErasureWorkerLogin(worker)).rejects.toMatchObject({code:'ACCOUNT_ERASURE_WORKER_LOGIN_UNSAFE'});}finally{await db.query(`revoke select(email) on public.profiles from ${login}`);}
 await expect(assertAccountErasureWorkerLogin(worker)).resolves.toBeUndefined();
 });
 it('installs idempotently after final sealing and denies raw proof/source mutation',async()=>{await installAccountProofRetention(db);await sealAccountProofRetention(db);for(const sql of ['delete from account_erasure.jobs','delete from public.account_deletion_requests','update account_erasure.photo_batches set completed_at=null'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_proof_retention_worker');await tx.query(sql);})).rejects.toMatchObject({code:'42501'});});
 it('keeps a fresh completed proof and permits neither fake owner context nor early pruning',async()=>{const p=await deleted();expect(await createPostgresAccountProofRetention(worker).prune(sig())).toEqual({removedRows:0,completedOwners:0});await expect(worker.run(async tx=>{await tx.query('set local role ido_account_proof_retention_worker');await tx.query("select set_config('app.proof_owner',$1,true)",[p.id]);const allowed=(await tx.query<{v:boolean}>('select account_erasure.proof_delete_allowed($1) v',[p.request])).rows[0]?.v;expect(allowed).toBe(false);})).resolves.toBeUndefined();});
 it('deletes genuinely aged completed metadata child-first, including the subject hash request, but retains the login-disabled FK tombstone',async()=>{const p=await deleted();
 // Synthetic aged completion, not a wall-clock/native-absence acceptance claim.
 await db.query("update account_erasure.coordinator_completions set completed_at=clock_timestamp()-interval '368 days' where request_id=$1",[p.request]);
 const result=await createPostgresAccountProofRetention(worker).prune(sig());expect(result.completedOwners).toBe(1);expect(result.removedRows).toBeGreaterThan(10);
 expect((await db.query('select 1 from account_erasure.jobs where user_id=$1',[p.id])).rows).toEqual([]);expect((await db.query('select 1 from public.account_deletion_requests where user_id=$1',[p.id])).rows).toEqual([]);expect((await db.query('select account_status,identity_subject,email from profiles where id=$1',[p.id])).rows[0]).toEqual({account_status:'deleted',identity_subject:null,email:null});
 expect(await createPostgresAccountProofRetention(worker).prune(sig())).toEqual({removedRows:0,completedOwners:0});
 });
 it('resumes child-first metadata pruning across bounded batches without deleting a referenced parent',async()=>{const p=await deleted();await db.query("update account_erasure.coordinator_completions set completed_at=clock_timestamp()-interval '368 days' where request_id=$1",[p.request]);
 await db.query("insert into account_erasure.auxiliary_legacy_sources(request_id,run_id,source_table,source_id,source_sha256) select $1,gen_random_uuid(),'synthetic_expired_source',i::text,repeat('a',64) from generate_series(1,101) i",[p.request]);
 const service=createPostgresAccountProofRetention(worker);const first=await service.prune(sig());expect(first.completedOwners).toBe(0);expect((await db.query('select count(*)::integer n from account_erasure.auxiliary_legacy_sources where request_id=$1',[p.request])).rows[0]?.n).toBe(1);
 let finished=false;for(let i=0;i<5;i++){if((await service.prune(sig())).completedOwners===1){finished=true;break;}}expect(finished).toBe(true);expect((await db.query('select 1 from account_erasure.jobs where request_id=$1',[p.request])).rows).toEqual([]);
 });
 it('expires a completed profile-absent restore proof only after every original object was actually confirmed absent',async()=>{const id=randomUUID(),sha='b'.repeat(64);await db.query("insert into account_erasure.restore_owners(snapshot_sha256,owner_id,replay_request,manifest_sha256,identity_sha256,expected_objects,profile_present,objects_complete,root_complete,created_at) values($1,$2,$3,repeat('c',64),repeat('d',64),1,false,true,true,now()-interval '368 days')",[sha,id,randomUUID()]);await db.query("insert into account_erasure.restore_objects(snapshot_sha256,owner_id,object_index,object_sha256,first_at,confirmed_at) values($1,$2,0,repeat('e',64),now()-interval '1 day',now()-interval '1 day'+interval '5 minutes')",[sha,id]);
 expect((await createPostgresAccountProofRetention(worker).prune(sig())).removedRows).toBe(2);expect((await db.query('select 1 from account_erasure.restore_owners where owner_id=$1',[id])).rows).toEqual([]);
 });
});
