import {beforeAll,afterAll,afterEach,describe,it,expect} from 'vitest';
import {randomUUID,createHash} from 'node:crypto';
import type {Database} from '../../server/core/database.ts';
import type {AccountErasureJournal} from '../../server/storage/account-erasure-journal.ts';
import {createPostgresDatabase} from '../../server/storage/postgres/database.ts';
import {createPostgresAccountRepository} from '../../server/storage/postgres/account-repository.ts';
import {createPostgresAccountErasureCoordinator} from '../../server/storage/postgres/account-erasure-coordinator.ts';
import {createPostgresAccountCaseErasure,installAccountCaseErasure} from '../../server/storage/postgres/account-case-erasure.ts';
import {createAccountErasureRuntime} from '../../server/orchestration/account-erasure-runtime.ts';
import {installAccountErasureRuntimeFixture} from '../fixtures/account-erasure-runtime-install.ts';
const url=process.env.CASE_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['localhost','127.0.0.1'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,sig=()=>new AbortController().signal,issuer='https://identity.example.test/realms/ido-consumer';
suite.sequential('closed case evidence restriction with real PostgreSQL capabilities',()=>{
 let db:Database,worker:Database;
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!,maxConnections:5});await installAccountErasureRuntimeFixture(db);const login='case_worker_'+randomUUID().replaceAll('-','');
 await db.query(`create role ${login} login noinherit password 'synthetic-case-only';grant ido_account_erasure_coordinator,ido_account_erasure_worker,ido_account_object_plan_worker,ido_account_purchase_erasure_worker,ido_account_retention_expiry_worker,ido_account_history_erasure_worker,ido_account_personal_erasure_worker,ido_account_content_erasure_worker,ido_account_database_erasure_worker,ido_account_auxiliary_erasure_worker,ido_account_security_retention_worker,ido_account_operational_retention_worker,ido_account_case_retention_worker to ${login}`);
 const c=new URL(url!);c.username=login;c.password='synthetic-case-only';worker=createPostgresDatabase({connectionString:c.href,maxConnections:2});});
 afterEach(async()=>{await db?.query("update account_erasure.jobs set state='attention_required',token=null,lease_until=null,error_code='ACCOUNT_ERASURE_SYNTHETIC_PARKED' where state in('ready','leased')");});
 afterAll(async()=>{await worker?.close();await db?.close();});
 async function owner(){const id=randomUUID();await createPostgresAccountRepository(db).ensureIdentity({accountId:id,issuer,subject:id,email:'case@example.test',displayName:'Synthetic case user',avatarUrl:null,role:'consumer',assuranceLevel:'aal1',authenticationMethods:[]});return id;}
 async function schedule(id:string){const d=await createPostgresAccountRepository(db).requestDeletion(id,randomUUID(),'synthetic-case-policy');await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[d.id]);return d.id;}
 function runtime(){let sealed=false;const hash=createHash('sha256').update('synthetic-case-empty-plan').digest('hex');
 // Protocol doubles only for an empty native-object plan and external identity; all database
 // guards, source records, retention timing and ordinary deletion stages below are real.
 const journal:AccountErasureJournal={async accept(){},async complete(){},async objectPlanState(){return {sealed,pageCount:0};},async pendingObjectPage(){throw Error('EMPTY_PLAN');},async appendObjectPage(){throw Error('EMPTY_PLAN');},async sealObjectPlan(_,n){expect(n).toBe(0);sealed=true;},async objectPlan(){if(!sealed)throw Error('UNSEALED');return {sha256:hash,pageCount:0};},async objectPage(){throw Error('EMPTY_PLAN');},async restoreWork(){return [];},async prune(){return 0;},close(){}};
 return createAccountErasureRuntime({database:worker,journal,identity:{async erase(){return {outcome:'absence_observed'};}},stores:{photos:new Map(),materials:new Map(),privateResults:new Map()}});}
 async function finish(r:ReturnType<typeof runtime>){for(let i=0;i<12;i++){const p=await r.runOnce(sig());if(p.account.status==='step_completed'&&p.account.step==='database')return p;if(p.account.status==='attention_required'||p.account.status==='completion_record_pending')throw Error(JSON.stringify(p));await db.query("update account_erasure.jobs set next_at=clock_timestamp() where state='ready'");}throw Error('UNFINISHED');}
 async function project(id:string){const p=randomUUID();await db.query("insert into creation_projects(id,user_id,title,status) values($1::uuid,$2,'Synthetic source','draft')",[p,id]);return p;}
 async function report(reporter:string,resource:string,status='resolved',old=false,details='Synthetic private complaint'){
 const id=randomUUID();await db.query(`insert into content_reports(id,reporter_id,resource_type,resource_id,category,details,status,request_fingerprint,source_event_key,created_at,resolved_at) values($1::uuid,$2,'creation',$3,'other',$4,$5,repeat('a',64),$1::text,now()-interval '8 months',case when $5='resolved' then now()-case when $6 then interval '7 months' else interval '1 hour' end end)`,[id,reporter,resource,details,status,old]);return id;}
 it('installs idempotently and denies raw source DML and private evidence reads to worker capabilities',async()=>{await installAccountCaseErasure(db);for(const sql of ['select privacy_payload from account_erasure.case_sources','delete from content_reports','update after_sale_events set note=\'x\''])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_case_retention_worker');await tx.query(sql);})).rejects.toMatchObject({code:'42501'});});
 it('closes ordinary resolved complaints, restricts personal text, and prunes only genuinely due evidence',async()=>{
 const id=await owner(),other=await owner(),p=await project(other),a=await report(id,p,'resolved',true),b=await report(other,p);const before=(await db.query('select * from content_reports where id=$1',[b])).rows[0];
 await schedule(id);const r=runtime();await finish(r);
 expect((await db.query('select account_status,email from profiles where id=$1',[id])).rows[0]).toEqual({account_status:'deleted',email:null});
 expect((await db.query('select details,resolution from content_reports where id=$1',[a])).rows[0]).toEqual({details:'',resolution:null});
 expect((await db.query('select * from content_reports where id=$1',[b])).rows[0]).toEqual(before);
 const q=(await db.query("select privacy_payload,retain_until=terminal_at+interval '6 months' finite from account_erasure.case_sources where source_id=$1",[a])).rows[0];expect(q).toMatchObject({privacy_payload:{details:'Synthetic private complaint'},finite:true});
 expect(await createPostgresAccountCaseErasure(worker).prune(sig())).toEqual({removed:1});
 expect((await db.query('select privacy_payload,source_sha256,expired_at is not null expired from account_erasure.case_sources where source_id=$1',[a])).rows[0]).toEqual({privacy_payload:{},source_sha256:null,expired:true});
 await expect(db.query("update content_reports set details='Reappeared' where id=$1",[a])).rejects.toThrow(/FROZEN|LOCKED/);
 });
 it('supports the actual withdrawn after-sale terminal status without changing monetary facts',async()=>{
 const id=await owner(),merchant=await owner(),store=randomUUID(),order=randomUUID(),fulfillment=randomUUID(),sale=randomUUID(),event=randomUUID();
 await db.query("insert into stores(id,owner_id,name,slug,store_type,status) values($1::uuid,$2,'Synthetic seller',$1::text,'merchant','active')",[store,merchant]);
 await db.query("insert into orders(id,order_no,user_id,status,payment_status,subtotal,total,idempotency_key,checkout_request_fingerprint,cancelled_at,created_at) values($1::uuid,$1::text,$2,'cancelled','unpaid',10,10,$3,repeat('a',64),now()-interval '1 day',now()-interval '3 days')",[order,id,randomUUID()]);
 await db.query("insert into order_fulfillments(id,order_id,store_id,store_name,status,subtotal) values($1::uuid,$2,$3,'Synthetic seller','cancelled',10)",[fulfillment,order,store]);
 await db.query("insert into after_sale_requests(id,request_no,order_id,fulfillment_id,user_id,store_id,request_type,status,reason_code,reason,requested_amount,created_at,resolved_at) values($1::uuid,$1::text,$2,$3,$4,$5,'refund_only','withdrawn','other','Synthetic personal explanation',10,now()-interval '2 days',now()-interval '1 day')",[sale,order,fulfillment,id,store]);
 await db.query("insert into after_sale_events(id,request_id,actor_id,actor_role,action,to_status,note,source_event_key,created_at) values($1::uuid,$2,$3,'consumer','withdraw','withdrawn','Synthetic private event',$1::text,now()-interval '1 day')",[event,sale,id]);
 await db.query("insert into after_sale_idempotency values($1::uuid,'create',$2,repeat('a',64),$3,null,now())",[id,randomUUID(),sale]);await schedule(id);await finish(runtime());
 expect((await db.query('select reason,status,requested_amount from after_sale_requests where id=$1',[sale])).rows[0]).toEqual({reason:'',status:'withdrawn',requested_amount:'10.00'});
 expect((await db.query('select note,evidence from after_sale_events where id=$1',[event])).rows[0]).toEqual({note:'',evidence:{}});
 expect((await db.query('select 1 from after_sale_idempotency where actor_id=$1',[id])).rows).toEqual([]);
 expect((await db.query('select count(*)::integer n from account_erasure.case_sources where source_id in($1,$2) and retain_until=terminal_at+interval \'3 years\' and expired_at is null',[sale,event])).rows[0]?.n).toBe(2);
 await expect(db.query("update after_sale_events set note='Tampered' where id=$1",[event])).rejects.toThrow();
 });
 it('blocks open complaints before archiving, external identity work or source minimization',async()=>{const id=await owner(),p=await project(await owner()),a=await report(id,p,'pending');await schedule(id);const result=await runtime().runOnce(sig());expect(result.account).toMatchObject({status:'attention_required',code:'ACCOUNT_ERASURE_CASE_OPEN'});expect((await db.query('select details from content_reports where id=$1',[a])).rows[0]?.details).toBe('Synthetic private complaint');expect((await db.query('select 1 from account_erasure.case_owners where owner_id=$1',[id])).rows).toEqual([]);});
 it('requires actual attachment ownership rather than inferring it from a URL in a closed complaint',async()=>{const id=await owner(),p=await project(await owner());await report(id,p,'resolved',false,'https://unknown.example.test/private-photo');await schedule(id);expect((await runtime().runOnce(sig())).account).toMatchObject({status:'attention_required',code:'ACCOUNT_ERASURE_CASE_ATTACHMENT_REVIEW_REQUIRED'});});
 it('preserves shared-case original retention dates when a second participant erases their account',async()=>{const first=await owner(),second=await owner(),p=await project(second),a=await report(first,p);await schedule(first);await finish(runtime());const before=(await db.query('select retain_until,privacy_payload from account_erasure.case_sources where source_id=$1',[a])).rows[0];await schedule(second);await finish(runtime());expect((await db.query('select retain_until,privacy_payload from account_erasure.case_sources where source_id=$1',[a])).rows[0]).toEqual(before);});
});
