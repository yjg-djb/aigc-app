import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import type {Database} from '../../server/core/database.ts';
import type {AccountErasureJournal} from '../../server/storage/account-erasure-journal.ts';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {createPostgresAccountRepository} from '../../server/storage/postgres/account-repository.ts';
import {createAccountService} from '../../server/orchestration/account-service.ts';
import {createAccountErasureRuntime} from '../../server/orchestration/account-erasure-runtime.ts';
import {readAccountErasureAvailability} from '../../server/storage/postgres/account-erasure-admission.ts';
import {accountErasureWorkerCapabilities} from '../../server/storage/postgres/account-erasure-worker-login.ts';
import {installAccountErasureRuntimeFixture} from '../fixtures/account-erasure-runtime-install.ts';
const url=process.env.ERASURE_ADMISSION_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,sig=()=>new AbortController().signal,issuer='https://identity.example.test/realms/ido-consumer';
suite.sequential('real executor admission metadata and public account boundary',()=>{
 let db:Database,worker:Database;const plan=createHash('sha256').update('synthetic-admission-empty-plan').digest('hex');
 const principal=()=>{const id=randomUUID();return {accountId:id,issuer,subject:id,email:'admission@example.test',displayName:'Synthetic acceptance',avatarUrl:null,role:'consumer' as const,assuranceLevel:'aal1' as const,authenticationMethods:[{method:'pwd',timestamp:Math.floor(Date.now()/1000)}]};};
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!,maxConnections:5});expect(await readAccountErasureAvailability(db)).toBe(false);await installAccountErasureRuntimeFixture(db);const login='admission_worker_'+randomUUID().replaceAll('-','');await db.query(`create role ${login} login noinherit password 'synthetic-admission-only';grant ${accountErasureWorkerCapabilities.join(',')} to ${login}`);const c=new URL(url!);c.username=login;c.password='synthetic-admission-only';worker=createPostgresDatabase({connectionString:c.href,maxConnections:2});});
 afterAll(async()=>{await worker?.close();await db?.close();});
 it('starts closed in both the public capability and POST, independently of the APP button',async()=>{const p=principal(),service=createAccountService(createPostgresAccountRepository(db));expect((await service.getCenter(p)).capabilities.deletion_request_available).toBe(false);await expect(service.requestDeletion(p,{idempotency_key:randomUUID()})).rejects.toMatchObject({code:'ACCOUNT_DELETION_UNAVAILABLE',statusCode:503});expect((await createPostgresAccountRepository(db).getCenter(p.accountId)).deletion).toBeNull();});
 it('permits APP acceptance only for one explicitly approved account while everyone else stays closed',async()=>{const p=principal(),other=principal(),repository=createPostgresAccountRepository(db),service=createAccountService(repository);await repository.ensureIdentity(p);await repository.ensureIdentity(other);
 await db.run(async tx=>{await tx.query('set local role ido_account_erasure_admission_operator');await tx.query('select account_erasure.admission_prepare_acceptance($1,$2)',[p.accountId,'c'.repeat(64)]);});
 expect((await service.getCenter(p)).capabilities.deletion_request_available).toBe(true);expect((await service.getCenter(other)).capabilities.deletion_request_available).toBe(false);expect(await readAccountErasureAvailability(db)).toBe(false);
 const requested=await service.requestDeletion(p,{idempotency_key:randomUUID()});expect(requested.status).toBe('scheduled');expect((await service.cancelDeletion(p,requested.id,{idempotency_key:randomUUID(),expected_version:requested.version})).status).toBe('cancelled');
 await db.run(async tx=>{await tx.query('set local role ido_account_erasure_admission_operator');await tx.query('select account_erasure.admission_close()');});expect((await service.getCenter(p)).capabilities.deletion_request_available).toBe(false);
 });
 it('requires a real completed DB acceptance request and keeps activation outside the worker/API capability',async()=>{await expect(db.run(async tx=>{await tx.query('set local role ido_account_erasure_admission_operator');await tx.query('select account_erasure.admission_activate($1,$2,$3,$4,$5)',[randomUUID(),randomUUID(),plan,'a'.repeat(64),'b'.repeat(64)]);})).rejects.toThrow('ACCOUNT_ERASURE_ADMISSION_COMPLETION_REQUIRED');await expect(worker.run(async tx=>{await tx.query('set local role ido_account_erasure_coordinator');await tx.query('select account_erasure.admission_close()');})).rejects.toMatchObject({code:'42501'});});
 it('requires a post-activation healthy worker phase and closes again when its heartbeat is stale',async()=>{
 const p=principal(),repository=createPostgresAccountRepository(db);await repository.ensureIdentity(p);const request=await repository.requestDeletion(p.accountId,randomUUID(),'synthetic-internal-acceptance');await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[request.id]);let sealed=false;
 // Test doubles cover only the empty external plan/identity protocol. These are not
 // production legal/SDK/cloud receipts and must never be used to activate deployment.
 const journal:AccountErasureJournal={async accept(){},async complete(){},async objectPlanState(){return {sealed,pageCount:0};},async pendingObjectPage(){throw Error('EMPTY');},async appendObjectPage(){throw Error('EMPTY');},async sealObjectPlan(){sealed=true;},async objectPlan(){return {pageCount:0,sha256:plan};},async objectPage(){throw Error('EMPTY');},async restoreWork(){return [];},async prune(){return 0;},close(){}};
 const runtime=createAccountErasureRuntime({database:worker,journal,identity:{async erase(){return {outcome:'absence_observed'};}},stores:{photos:new Map(),materials:new Map(),privateResults:new Map()}});let complete=false;
 for(let i=0;i<8;i++){const r=await runtime.runOnce(sig());if(r.account.status==='attention_required')throw Error(JSON.stringify(r));if(r.account.status==='step_completed'&&r.account.step==='database'){complete=true;break;}await db.query("update account_erasure.jobs set next_at=clock_timestamp() where state='ready'");}expect(complete).toBe(true);expect(await readAccountErasureAvailability(db)).toBe(false);
 await db.run(async tx=>{await tx.query('set local role ido_account_erasure_admission_operator');await tx.query('select account_erasure.admission_activate($1,$2,$3,$4,$5)',[p.accountId,request.id,plan,'a'.repeat(64),'b'.repeat(64)]);});expect(await readAccountErasureAvailability(db)).toBe(false);
 await runtime.runOnce(sig());expect(await readAccountErasureAvailability(db)).toBe(true);
 const next=principal(),service=createAccountService(repository);expect((await service.getCenter(next)).capabilities.deletion_request_available).toBe(true);const scheduled=await service.requestDeletion(next,{idempotency_key:randomUUID()});expect(scheduled.status).toBe('scheduled');
 await db.query("update account_erasure.admission set last_worker_ok_at=clock_timestamp()-interval '16 minutes' where singleton");expect(await readAccountErasureAvailability(db)).toBe(false);
 await expect(service.requestDeletion(principal(),{idempotency_key:randomUUID()})).rejects.toMatchObject({code:'ACCOUNT_DELETION_UNAVAILABLE'});
 const cancelled=await service.cancelDeletion(next,scheduled.id,{expected_version:scheduled.version,idempotency_key:randomUUID()});expect(cancelled.status).toBe('cancelled');
 });
 it('rejects a changed public readiness facade rather than trusting its boolean',async()=>{const original=(await db.query<{body:string}>("select pg_get_functiondef('public.account_erasure_available(uuid)'::regprocedure) body")).rows[0]!.body;await db.query('create or replace function public.account_erasure_available(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog as $$select true$$');try{await expect(readAccountErasureAvailability(db)).rejects.toMatchObject({code:'ACCOUNT_DELETION_UNAVAILABLE'});}finally{await db.query(original);}});
});
