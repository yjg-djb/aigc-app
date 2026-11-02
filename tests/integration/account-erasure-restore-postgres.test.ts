import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {randomUUID,createHash} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import type {Database} from '../../server/core/database.ts';
import type {AccountErasureJournal,AccountErasureRestoreWork} from '../../server/storage/account-erasure-journal.ts';
import type {AccountErasureObjectSnapshot} from '../../server/context/account-erasure-object-plan.ts';
import type {MaterialObjectCleaner} from '../../server/context/creative-material.ts';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {createPostgresAccountRepository} from '../../server/storage/postgres/account-repository.ts';
import {createMaterialRepository} from '../../server/storage/postgres/creative-material-repository.ts';
import {installAccountErasureRuntimeFixture} from '../fixtures/account-erasure-runtime-install.ts';
import {createAccountErasureRuntime} from '../../server/orchestration/account-erasure-runtime.ts';
import {createAccountErasureRestoreService} from '../../server/orchestration/account-erasure-restore.ts';
import {createPostgresAccountErasureRestore} from '../../server/storage/postgres/account-erasure-restore.ts';
const sourceUrl=process.env.RESTORE_SOURCE_TEST_DATABASE_URL,targetUrl=process.env.RESTORE_TARGET_TEST_DATABASE_URL,docker=process.env.RESTORE_TEST_DOCKER_BIN;
for(const url of [sourceUrl,targetUrl])if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_RESTORE_DATABASE_REQUIRED');}
const suite=sourceUrl&&targetUrl&&docker?describe:describe.skip,run=promisify(execFile),sig=()=>new AbortController().signal;
const container='ido-erasure-content-20261102-v1',owner='11111111-1111-4111-a111-111111111111',absentOwner='22222222-2222-4222-a222-222222222222',issuer='https://identity.example.test/realms/ido-consumer',storage='oss-v1:'+'7'.repeat(64);
const sha=(x:unknown)=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
suite.sequential('actual pg_dump/pg_restore with closed-entry erasure replay',()=>{
 let source:Database,worker:Database,foreign:Database|undefined,restorer:ReturnType<typeof createAccountErasureRestoreService>,snapshotAt:string,snapshotSha:string,materialKey:string,backup:string,target:string;
 let removed=0,wrongReceipt=false;const objects=new Set<string>(),identityCalls:string[]=[];
 // Protocol double ONLY for the independent-journal boundary in this DB restore test.
 // Linux 0700/0600, actual HMAC, encrypted pages, crash locking and restore-window
 // checks have their separate real-filesystem suite; this fixture attests none of them.
 const entries=new Map<string,{work:AccountErasureRestoreWork;pages:AccountErasureObjectSnapshot[][];sealed:boolean}>();
 const journal:AccountErasureJournal={
  async accept(w){const prior=entries.get(w.requestId);if(prior){expect(prior.work.userId).toBe(w.userId);return;}entries.set(w.requestId,{work:{...w,state:'accepted'},pages:[],sealed:false});},
  async complete(w){const e=entries.get(w.requestId)!;if(!e.sealed)throw Error('PLAN_REQUIRED');e.work={...e.work,state:'completed'};},
  async appendObjectPage(w,i,objects){const e=entries.get(w.requestId)!;if(e.sealed||e.pages.length!==i)throw Error('PAGE_ORDER');e.pages.push([...objects]);},
  async sealObjectPlan(w,n){const e=entries.get(w.requestId)!;expect(e.pages.length).toBe(n);e.sealed=true;},
  async objectPlanState(w){const e=entries.get(w.requestId);if(!e)throw Error('ACCEPTANCE_REQUIRED');return {sealed:e.sealed,pageCount:e.pages.length};},
  async objectPlan(w){const e=entries.get(w.requestId)!;if(!e.sealed)throw Error('PLAN_REQUIRED');return {sha256:sha([w.requestId,w.userId,e.pages]),pageCount:e.pages.length};},
  async pendingObjectPage(w,i){return entries.get(w.requestId)!.pages[i]!;},async objectPage(w,i){return entries.get(w.requestId)!.pages[i]!;},
  async restoreWork(){return [...entries.values()].map(e=>e.work);},async prune(){return 0;},close(){},
 };
 const materialCleaner:MaterialObjectCleaner={storageIdentity:storage,async removeMaterial(m){removed++;objects.delete(m.objectKey);return {outcome:'absence_observed',objectKey:wrongReceipt?'creation-materials/wrong':m.objectKey};}};
 const identity={async erase(i:{issuer:string;subject:string}){expect(i.issuer).toBe(issuer);identityCalls.push(i.subject);return {outcome:'absence_observed' as const};}};
 const stores={photos:new Map(),materials:new Map([[storage,materialCleaner]]),privateResults:new Map()};
 async function command(...args:string[]){return run(docker!,['exec',container,...args],{maxBuffer:1024*1024,windowsHide:true});}
 async function isolation(allow:boolean){await command('psql','-U','postgres','-d','postgres','-v','ON_ERROR_STOP=1','-c',`alter database ${target} allow_connections ${allow?'true':'false'}`);}
 async function createOwner(id:string){await createPostgresAccountRepository(source).ensureIdentity({accountId:id,issuer,subject:id,email:null,displayName:'Synthetic restore account',avatarUrl:null,role:'consumer',assuranceLevel:'aal1',authenticationMethods:[]});}
 async function schedule(id:string){const r=await createPostgresAccountRepository(source).requestDeletion(id,randomUUID(),'synthetic-restore');await source.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[r.id]);return r.id;}
 beforeAll(async()=>{
  source=createPostgresDatabase({connectionString:sourceUrl!,maxConnections:2});await installAccountErasureRuntimeFixture(source);await createOwner(owner);
  await source.query("insert into notifications(user_id,type,title,body) values($1,'system','Synthetic','Private snapshot content')",[owner]);
  const sourceName=new URL(sourceUrl!).pathname.slice(1);target=new URL(targetUrl!).pathname.slice(1);backup='/tmp/ido-synthetic-'+target+'.dump';
  snapshotAt=new Date().toISOString();await command('pg_dump','-U','postgres','-Fc','-f',backup,sourceName);snapshotSha=(await command('sha256sum',backup)).stdout.split(' ')[0]!;
  // This material and a second complete account exist only AFTER the actual backup.
  const material=await createMaterialRepository(source,'https://media.example.test').reserve(owner,{name:'Synthetic after-backup file',contentType:'image/png',byteLength:16,md5:'a'.repeat(32)},randomUUID(),storage);
  await createMaterialRepository(source,'https://media.example.test').ready(owner,material.id,'8'.repeat(64));materialKey=material.objectKey;objects.add(materialKey);
  const request=await schedule(owner),original=createAccountErasureRuntime({database:source,journal,identity,stores,onlyRequestId:request});
  expect(await original.runAccountPhase(sig())).toMatchObject({status:'step_pending',step:'private_data'});await pause(10100);
  expect(await original.runAccountPhase(sig())).toMatchObject({status:'step_pending',step:'private_data'});expect((await journal.objectPlanState({userId:owner,requestId:request})).sealed).toBe(true);
  // A late native write is not part of the backed-up DB. Replay must find it in
  // the independent sealed plan rather than concluding that no DB row means no file.
  objects.add(materialKey);removed=0;
  await createOwner(absentOwner);const second=await schedule(absentOwner),other=createAccountErasureRuntime({database:source,journal,identity,stores,onlyRequestId:second});
  for(let i=0;i<3;i++)expect((await other.runAccountPhase(sig())).status).toBe('step_completed');
  identityCalls.length=0;
  await command('pg_restore','-U','postgres','-d',target,'--exit-on-error',backup);
  const login='restore_worker_'+randomUUID().replaceAll('-','');
  await source.query(`create role ${login} login noinherit password 'synthetic-restore-worker-only';grant ido_account_erasure_restore_worker,ido_account_erasure_coordinator,ido_account_erasure_worker,ido_account_object_plan_worker,ido_account_purchase_erasure_worker,ido_account_retention_expiry_worker,ido_account_history_erasure_worker,ido_account_personal_erasure_worker,ido_account_content_erasure_worker,ido_account_database_erasure_worker,ido_account_auxiliary_erasure_worker,ido_account_security_retention_worker,ido_account_operational_retention_worker to ${login}`);
  const connection=new URL(targetUrl!);connection.username=login;connection.password='synthetic-restore-worker-only';worker=createPostgresDatabase({connectionString:connection.href,maxConnections:1,idleTimeoutMs:86400000});expect((await worker.health()).reachable).toBe(true);
  foreign=createPostgresDatabase({connectionString:targetUrl!,maxConnections:1});await foreign.health();restorer=createAccountErasureRestoreService({database:worker,journal,identity,stores});
 });
 afterAll(async()=>{await foreign?.close();await worker?.close();if(target)await isolation(true);await source?.close();if(backup)await command('rm','--',backup);});
 it('refuses an open database, and also refuses a still-connected API/operator session',async()=>{
  await expect(restorer.prepare(snapshotAt,snapshotSha,sig())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RESTORE_ISOLATION_REQUIRED'});
  await isolation(false);await expect(restorer.prepare(snapshotAt,snapshotSha,sig())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RESTORE_ISOLATION_REQUIRED'});
  expect(removed).toBe(0);expect(identityCalls).toEqual([]);await foreign!.close();foreign=undefined;
 });
 it('checks every original store before freezing or running any native mutation',async()=>{
  const missing=createAccountErasureRestoreService({database:worker,journal,identity,stores:{photos:new Map(),materials:new Map(),privateResults:new Map()}});
  await expect(missing.prepare(snapshotAt,snapshotSha,sig())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RESTORE_ORIGINAL_STORE_REQUIRED'});expect(removed).toBe(0);
  expect(await restorer.prepare(snapshotAt,snapshotSha,sig())).toMatchObject({status:'restore-prepared',accounts:2,objects:1,admissionOpened:false});
 });
 it('does not give the restore login direct profile/receipt writes or admission control',async()=>{
  for(const statement of ["update profiles set account_status='active'",'delete from account_erasure.restore_owners'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_erasure_restore_worker');await tx.query(statement);})).rejects.toMatchObject({code:'42501'});
  // Keep the pinned maintenance session: Pool.query deliberately discards a client
  // on query errors, whereas run() rolls back the denied DDL on the same connection.
  await expect(worker.run(tx=>tx.query(`alter database ${target} allow_connections true`))).rejects.toMatchObject({code:'42501'});
 });
 it('replays after a REAL five-minute gap, including a file and identity absent from the restored DB, and leaves admission closed',async()=>{
  wrongReceipt=true;await expect(restorer.runOnce(sig())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_RESTORE_NATIVE_PROOF_UNCONFIRMED'});wrongReceipt=false;
  const first=await restorer.runOnce(sig());expect(first).toMatchObject({status:'pending',observedObjects:1,admissionOpened:false});expect(identityCalls).toEqual([]);expect(objects.has(materialKey)).toBe(false);
  const next=Date.parse((first as {nextCheckAt:string}).nextCheckAt),remaining=next-Date.now();expect(remaining).toBeGreaterThan(290000);
  const before=removed;expect(await restorer.runOnce(sig())).toMatchObject({status:'pending'});expect(removed).toBe(before);
  // Actual wall-clock passage: no replacement clock function, time injection or
  // old proof imported into the new replay task. The worker remains the sole session.
  await pause(Math.max(0,next-Date.now())+150);objects.add(materialKey);
  expect(await restorer.runOnce(sig())).toMatchObject({status:'pending',admissionOpened:false});expect(objects.has(materialKey)).toBe(false);
  await pause(10100);let result:{status:string};
  for(let i=0;i<8;i++){result=await restorer.runOnce(sig());expect(result).not.toMatchObject({status:'attention_required'});if(result.status==='restore-replay-verified')break;if(result.status==='pending')await pause(10100);}
  expect(result!.status).toBe('restore-replay-verified');expect(identityCalls.sort()).toEqual([owner,absentOwner]);
  await createPostgresAccountErasureRestore(worker).gate();
  const blocked=createPostgresDatabase({connectionString:targetUrl!});try{expect((await blocked.health()).reachable).toBe(false);}finally{await blocked.close();}
 });
});
