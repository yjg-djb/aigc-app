import { beforeAll,afterAll,describe,it,expect } from "vitest";
import { randomUUID,randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Database } from "../../server/core/database.ts";
import { createPostgresDatabase } from "../../server/storage/postgres/database.ts";
import { installMobileAuthMaintenance,createMobileAuthMaintenance } from "../../server/storage/postgres/mobile-auth-maintenance.ts";
const url=process.env.AUTH_MAINTENANCE_TEST_DATABASE_URL;
if(url){const u=new URL(url);if(!['127.0.0.1','localhost'].includes(u.hostname)||!/^\/erasure_test_[a-z0-9_]+$/u.test(u.pathname))throw Error('ISOLATED_AUTH_MAINTENANCE_DATABASE_REQUIRED');}
const suite=url?describe:describe.skip,signal=()=>new AbortController().signal;
suite.sequential('physical expired authentication maintenance',()=>{
 let db:Database,worker:Database;
 beforeAll(async()=>{
  db=createPostgresDatabase({connectionString:url!});await db.query(await readFile('ops/mobile-candidate/mobile-phone-auth.sql','utf8'));await db.query(await readFile('ops/mobile-candidate/mobile-native-login-quota.sql','utf8'));await installMobileAuthMaintenance(db);
  const login='auth_maintenance_'+randomUUID().replaceAll('-','');await db.query(`create role ${login} login noinherit password 'synthetic-auth-maintenance-only';grant ido_account_auth_maintenance_worker to ${login}`);
  const c=new URL(url!);c.username=login;c.password='synthetic-auth-maintenance-only';worker=createPostgresDatabase({connectionString:c.href});
 });
 afterAll(async()=>{await worker?.close();await db?.close();});
 const maintenance=()=>createMobileAuthMaintenance(worker);
 it('deletes only expired challenges and quota windows, retaining valid rows',async()=>{
  const stale=randomBytes(32).toString('base64url'),fresh=randomBytes(32).toString('base64url');
  await db.query("insert into mobile_auth.sms_challenges(id,phone,digest,binding,expires_at,attempts_left) values($1,'+8619900000001',repeat('a',64),$2,now()-interval '1 minute',5),($3,'+8619900000001',repeat('b',64),$2,now()+interval '5 minutes',5)",[stale,randomBytes(32).toString('base64url'),fresh]);
  await db.query("insert into mobile_auth.sms_send_reservations values(repeat('a',64),now()-interval '25 hours'),(repeat('b',64),now()-interval '20 hours')");
  await db.query("insert into mobile_auth.native_login_reservations values(repeat('a',64),now()-interval '11 minutes'),(repeat('b',64),now()-interval '2 minutes')");
  expect(await maintenance().runOnce(signal())).toEqual({status:'expired-auth-data-purged',challenges:1,smsQuotaRecords:1,nativeQuotaRecords:1,moreDue:false});
  expect((await db.query('select id from mobile_auth.sms_challenges')).rows).toEqual([{id:fresh}]);
  expect((await db.query<{quota_key:string}>('select quota_key from mobile_auth.sms_send_reservations')).rows.map(x=>x.quota_key)).toEqual(['b'.repeat(64)]);
  expect((await db.query<{quota_key:string}>('select quota_key from mobile_auth.native_login_reservations')).rows.map(x=>x.quota_key)).toEqual(['b'.repeat(64)]);
 });
 it('has no direct access to phone/digest rows and cannot delete an active reservation',async()=>{
  for(const sql of ['select phone,digest from mobile_auth.sms_challenges','delete from mobile_auth.sms_send_reservations'])await expect(worker.run(async tx=>{await tx.query('set local role ido_account_auth_maintenance_worker');await tx.query(sql);})).rejects.toMatchObject({code:'42501'});
 });
 it('uses bounded batches and reports an actual backlog instead of silently truncating',async()=>{
  await db.query("insert into mobile_auth.sms_challenges(id,phone,digest,binding,expires_at,attempts_left) select lpad(g::text,43,'a'),'+8619900000001',repeat('c',64),repeat('d',43),now()-interval '1 minute',0 from generate_series(1,1001) g");
  expect(await maintenance().runOnce(signal())).toMatchObject({challenges:1000,moreDue:true});expect(await maintenance().runOnce(signal())).toMatchObject({challenges:1,moreDue:false});
 });
 it('rejects unreviewed fields or source triggers before invoking a purge',async()=>{
  await db.query('alter table mobile_auth.sms_challenges add column unreviewed_private jsonb');
  try{await expect(maintenance().runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUTH_MAINTENANCE_SOURCE_CHANGED'});}finally{await db.query('alter table mobile_auth.sms_challenges drop column unreviewed_private');}
  await db.query("create function mobile_auth.synthetic_unreviewed_trigger() returns trigger language plpgsql as $$begin return old;end$$;create trigger synthetic_unreviewed_trigger before delete on mobile_auth.sms_challenges for each row execute function mobile_auth.synthetic_unreviewed_trigger()");
  try{await expect(maintenance().runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUTH_MAINTENANCE_SOURCE_CHANGED'});}finally{await db.query('drop trigger synthetic_unreviewed_trigger on mobile_auth.sms_challenges;drop function mobile_auth.synthetic_unreviewed_trigger()');}
 });
 it('verifies function and source capability integrity before executing privileged SQL',async()=>{
  const definition=(await db.query<{definition:string}>("select pg_get_functiondef('account_auth_maintenance.purge()'::regprocedure) definition")).rows[0]!.definition;
  await db.query("create or replace function account_auth_maintenance.purge() returns table(challenges bigint,sms_quotas bigint,native_quotas bigint,more_due boolean) language plpgsql security definer set search_path=pg_catalog,mobile_auth set timezone='UTC' as $$begin raise exception 'SYNTHETIC_UNVERIFIED_FUNCTION_EXECUTED';end$$");
  try{await expect(maintenance().runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUTH_MAINTENANCE_SCHEMA_CHANGED'});}finally{await db.query(definition);}
  await db.query('grant delete on mobile_auth.sms_challenges to ido_account_auth_maintenance_worker');
  try{await expect(maintenance().runOnce(signal())).rejects.toMatchObject({code:'ACCOUNT_ERASURE_AUTH_MAINTENANCE_SCHEMA_CHANGED'});}finally{await db.query('revoke delete on mobile_auth.sms_challenges from ido_account_auth_maintenance_worker');}
  await installMobileAuthMaintenance(db);
 });
});
