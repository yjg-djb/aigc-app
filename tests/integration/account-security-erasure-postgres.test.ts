import { beforeAll,afterAll,describe,it,expect } from "vitest";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { applyPostgresMigrations } from "../../server/storage/postgres/migrations.ts";
import { designerOrderIntentsMigrations } from "../../server/candidates/designer-order-intents-migrations.ts";
import { createPostgresAccountRepository } from "../../server/storage/postgres/account-repository.ts";
import { accountErasureSql,createPostgresAccountErasureRepository } from "../../server/storage/postgres/account-erasure-repository.ts";
import { installAccountSecurityErasure,createPostgresAccountSecurityErasure } from "../../server/storage/postgres/account-security-erasure.ts";
const url=process.env.SECURITY_ERASURE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_LOCAL_SECURITY_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,s=()=>new AbortController().signal;
suite.sequential('security evidence minimization and finite physical expiry',()=>{
 let db:Database,worker:Database;const ids=Array.from({length:5},()=>randomUUID()),issuer='https://identity.example.test/realms/ido-consumer';let heldReport:string,oldIds:string[],freshIds:string[];
 // Domain fixture only; this deliberately does not attest whole-account deletion.
 const root=()=>createPostgresAccountErasureRepository(db,{async verify(){}}),service=()=>createPostgresAccountSecurityErasure(worker);
 beforeAll(async()=>{db=createPostgresDatabase({connectionString:url!});await db.query(await readFile("ido-ai-engine/backend/migrations/0002_creative_profiles.sql","utf8"));await db.query(await readFile("ido-ai-engine/backend/migrations/0003_durable_creative_tasks.sql","utf8"));await applyPostgresMigrations(db,designerOrderIntentsMigrations);await db.query(accountErasureSql);
  for(const id of ids)await createPostgresAccountRepository(db).ensureIdentity({accountId:id,subject:id,issuer,email:null,displayName:'Synthetic security owner',avatarUrl:null,role:'consumer',assuranceLevel:'aal1',authenticationMethods:[]});
  oldIds=(await db.query<{id:string}>(`insert into account_security_events(user_id,subject_hash,event_type,summary,created_at) select $1,repeat('a',64),'profile.updated','{"version":1}',clock_timestamp()-interval '6 months'-interval '1 day' from generate_series(1,502) returning id`,[ids[0]])).rows.map(r=>r.id);
  freshIds=(await db.query<{id:string}>(`insert into account_security_events(user_id,subject_hash,event_type,summary,created_at) values($1,repeat('a',64),'profile.updated','{"version":1}',clock_timestamp()-interval '6 months'+interval '1 day'),($1,repeat('a',64),'profile.updated','{"version":1}',clock_timestamp()) returning id`,[ids[0]])).rows.map(r=>r.id);
  await db.query(`insert into account_security_events(user_id,subject_hash,event_type,summary,created_at) values($1,repeat('b',64),'profile.updated','{"version":1}',clock_timestamp()-interval '6 months'-interval '1 day'),($2,repeat('c',64),'profile.updated','{"version":2}',clock_timestamp()),($2,repeat('c',64),'preferences.updated','{"version":3}',clock_timestamp()),($3,repeat('d',64),'profile.updated','{"unknownPrivateText":"synthetic-only"}',clock_timestamp())`,[ids[1],ids[2],ids[3]]);
  await db.query(`insert into account_security_events(user_id,subject_hash,event_type,summary) select $1,repeat('e',64),'profile.updated','{"version":1}' from generate_series(1,105)`,[ids[4]]);
  heldReport=randomUUID();await db.query("insert into content_reports(id,reporter_id,resource_type,resource_id,category,request_fingerprint,source_event_key) values($1::uuid,$2::uuid,'creation',$3::uuid,'synthetic',repeat('e',64),'synthetic:'||$1::text)",[heldReport,ids[1],randomUUID()]);
  await installAccountSecurityErasure(db);const login='security_worker_'+randomUUID().replaceAll('-','');await db.query(`create role ${login} login noinherit password 'synthetic-security-worker-only';grant ido_account_security_retention_worker,ido_account_erasure_coordinator to ${login}`);
  const conn=new URL(url!);conn.username=login;conn.password='synthetic-security-worker-only';worker=createPostgresDatabase({connectionString:conn.href});
 });
 afterAll(async()=>{await worker?.close();await db?.close();});
 async function privateClaim(id:string){const req=await createPostgresAccountRepository(db).requestDeletion(id,randomUUID(),'synthetic-security');await db.query("update account_deletion_requests set requested_at=now()-interval '8 days',scheduled_for=now()-interval '1 second' where id=$1",[req.id]);const c=(await root().claim())!;expect(c.userId).toBe(id);return c;}
 it('expires only due logs in bounded batches and leaves recent or actively disputed evidence intact',async()=>{
  const first=await service().prune(s());expect(first).toEqual({removed:500,heldDueAtLeast:1,reviewRequired:true});expect(await service().prune(s())).toEqual({removed:2,heldDueAtLeast:1,reviewRequired:true});
  expect((await db.query('select id from account_security_events where id=any($1::bigint[])',[oldIds])).rows).toHaveLength(0);expect((await db.query('select id from account_security_events where id=any($1::bigint[])',[freshIds])).rows).toHaveLength(2);
  expect((await db.query('select id from account_security_events where user_id=$1',[ids[1]])).rows).toHaveLength(1);
 });
 it('does not accept client backdating or extra private payload fields in new security events',async()=>{
  const before=Date.now();const row=(await db.query<{created_at:Date}>(`insert into account_security_events(user_id,subject_hash,event_type,summary,created_at) values($1,repeat('a',64),'profile.updated','{"version":1}','2000-01-01') returning created_at`,[ids[0]])).rows[0];expect(row!.created_at.getTime()).toBeGreaterThanOrEqual(before-1000);
  await expect(db.query(`insert into account_security_events(user_id,subject_hash,event_type,summary) values($1,repeat('a',64),'profile.updated','{"version":1,"phone":"synthetic-private"}')`,[ids[0]])).rejects.toThrow('ACCOUNT_ERASURE_SECURITY_UNREVIEWED_PAYLOAD');
 });
 it('minimizes old action payloads only under the exact final deletion lease, retaining necessary trace identifiers until expiry',async()=>{
  let c=await privateClaim(ids[2]!);await service().preflight(c,s());await expect(service().preflight({...c,identity:{...c.identity,subject:randomUUID()}},s())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_SECURITY_AUTHORITY_REQUIRED'});
  await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;
  await expect(service().verifyClosed(c,s())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_SECURITY_PAYLOAD_REMAINS'});await expect(service().runBatch({...c,token:randomUUID()},s())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_SECURITY_AUTHORITY_REQUIRED'});expect((await service().runBatch(c,s())).complete).toBe(true);await service().verifyClosed(c,s());
  const rows=(await db.query<{summary:object;user_id:string;subject_hash:string}>('select summary,user_id,subject_hash from account_security_events where user_id=$1',[ids[2]])).rows;expect(rows.length).toBeGreaterThan(0);expect(rows.every(r=>JSON.stringify(r.summary)==='{"accountErased":true}'&&r.user_id===ids[2]&&r.subject_hash.length===64)).toBe(true);
  await expect(db.query(`insert into account_security_events(user_id,subject_hash,event_type,summary) values($1,repeat('a',64),'profile.updated','{"version":1}')`,[ids[2]])).rejects.toThrow('ACCOUNT_ERASURE_SECURITY_OWNER_FROZEN');await root().fail(c,'ACCOUNT_ERASURE_SCOPE_UNREVIEWED');
 });
 it('continues a large account in bounded metadata batches without shortening the retention period',async()=>{
  let c=await privateClaim(ids[4]!);await root().advance(c);c=(await root().claim())!;await root().advance(c);c=(await root().claim())!;
  expect(await service().runBatch(c,s())).toEqual({complete:false,remaining:6});await expect(service().verifyClosed(c,s())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_SECURITY_PAYLOAD_REMAINS'});
  expect(await service().runBatch(c,s())).toEqual({complete:true,remaining:0});await service().verifyClosed(c,s());
  expect((await db.query('select count(*)::int n from account_security_events where user_id=$1',[ids[4]])).rows[0]?.n).toBe(106);await root().fail(c,'ACCOUNT_ERASURE_SCOPE_UNREVIEWED');
 });
 it('refuses unreviewed historical payloads and outstanding cases before minimization',async()=>{
  for(const [id,code] of [[ids[3],'ACCOUNT_ERASURE_SECURITY_UNREVIEWED_PAYLOAD'],[ids[1],'ACCOUNT_ERASURE_SECURITY_CASE_REVIEW_REQUIRED']] as const){const c=await privateClaim(id!);await expect(service().preflight(c,s())).rejects.toMatchObject({code});await root().fail(c,'ACCOUNT_ERASURE_SCOPE_UNREVIEWED');}
 });
 it('exposes no raw log read or direct mutation grant and detects widened capabilities',async()=>{
  await expect(worker.run(async tx=>{await tx.query('set local role ido_account_security_retention_worker');await tx.query('select summary from account_security_events');})).rejects.toThrow('permission denied');
  await expect(db.query('delete from account_security_events where id=$1',[freshIds[0]])).rejects.toThrow('ACCOUNT_ERASURE_SECURITY_MUTATION_FORBIDDEN');
  await db.query('grant delete on account_security_events to ido_account_security_retention_worker');try{await expect(service().prune(s())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_SECURITY_SCHEMA_CHANGED'});}finally{await db.query('revoke delete on account_security_events from ido_account_security_retention_worker');}
  await db.query('alter table account_erasure.security_schema add constraint synthetic_marker_probe check(version<10)');try{await expect(service().prune(s())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_SECURITY_SCHEMA_CHANGED'});}finally{await db.query('alter table account_erasure.security_schema drop constraint synthetic_marker_probe');}
  await installAccountSecurityErasure(db);
 });
 it('does not mistake a held expiry record for idle successful cleanup',async()=>{expect(await service().prune(s())).toMatchObject({removed:0,reviewRequired:true});await db.query("update content_reports set status='resolved',resolved_at=now() where id=$1",[heldReport]);expect(await service().prune(s())).toEqual({removed:1,heldDueAtLeast:0,reviewRequired:false});});
});
