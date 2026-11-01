import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError } from "../../context/account-erasure.ts";
import { fullErasureRelationShape } from "./account-full-erasure-catalog.ts";
const role="ido_account_auth_maintenance_worker",namespace="account_auth_maintenance";
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_AUTH_MAINTENANCE_"+s);
const expected=fullErasureRelationShape.filter(r=>r.name.startsWith('mobile_auth.'));
const sha=(x:string)=>createHash('sha256').update(x).digest('hex');
const sql=`
create schema ${namespace};revoke all on schema ${namespace} from public;
create function ${namespace}.purge() returns table(challenges bigint,sms_quotas bigint,native_quotas bigint,more_due boolean)
language plpgsql security definer set search_path=pg_catalog,mobile_auth set timezone='UTC' as $$begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_AUTH_MAINTENANCE_AUTHORITY_REQUIRED';end if;
 delete from mobile_auth.sms_challenges where ctid in(select ctid from mobile_auth.sms_challenges where expires_at<=clock_timestamp() order by expires_at,id limit 1000);get diagnostics challenges=row_count;
 delete from mobile_auth.sms_send_reservations where ctid in(select ctid from mobile_auth.sms_send_reservations where reserved_at<clock_timestamp()-interval '24 hours' order by reserved_at,quota_key limit 1000);get diagnostics sms_quotas=row_count;
 delete from mobile_auth.native_login_reservations where ctid in(select ctid from mobile_auth.native_login_reservations where reserved_at<clock_timestamp()-interval '10 minutes' order by reserved_at,quota_key limit 1000);get diagnostics native_quotas=row_count;
 more_due:=exists(select 1 from mobile_auth.sms_challenges where expires_at<=clock_timestamp()) or exists(select 1 from mobile_auth.sms_send_reservations where reserved_at<clock_timestamp()-interval '24 hours') or exists(select 1 from mobile_auth.native_login_reservations where reserved_at<clock_timestamp()-interval '10 minutes');return next;
end $$;
revoke all on function ${namespace}.purge() from public;
grant usage on schema ${namespace},mobile_auth to ${role};grant execute on function ${namespace}.purge() to ${role};
create table ${namespace}.schema_version(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on ${namespace}.schema_version from public;grant select on ${namespace}.schema_version to ${role};
`;
const checksum=sha(sql);
async function source(tx:QueryExecutor){
 await tx.query('set local search_path=pg_catalog');
 try{const rows=(await tx.query<{name:string;kind:string;columns:unknown}>(`select n.nspname||'.'||c.relname name,c.relkind kind,
  (select json_agg(json_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,case when d.oid is null then null else encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid),'UTF8')),'hex') end) order by a.attnum)
   from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) columns
  from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='mobile_auth' and c.relkind in('r','p','v','m','f') order by c.relname`)).rows;
  if(rows.length!==expected.length||rows.some(r=>{const e=expected.find(x=>x.name===r.name);return !e||e.kind!==r.kind||sha(JSON.stringify(r.columns))!==e.columnsSha256;}))throw fail('SOURCE_CHANGED');
  const drift=(await tx.query<{unsafe:boolean}>(`select exists(select 1 from pg_trigger t where not t.tgisinternal and t.tgrelid=any($1::regclass[]))
   or exists(select 1 from pg_constraint k where k.contype='f' and k.confrelid=any($1::regclass[]))
   or exists(select 1 from pg_policy where polrelid=any($1::regclass[]))
   or exists(select 1 from pg_class where oid=any($1::regclass[]) and (relrowsecurity or relforcerowsecurity)) unsafe`,[expected.map(r=>r.name)])).rows[0];
  if(drift?.unsafe!==false)throw fail('SOURCE_CHANGED');
 }finally{await tx.query('set local search_path=public,pg_catalog');}
}
async function authority(tx:QueryExecutor){
 const r=(await tx.query<{sha:string}>(`select encode(sha256(convert_to(jsonb_build_object(
  'function',(select jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) from pg_proc p where p.oid=to_regprocedure('${namespace}.purge()')),
  'marker',(select jsonb_build_array(c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) from pg_class c where c.oid='${namespace}.schema_version'::regclass),
  'shape',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl) order by a.attnum) from pg_attribute a where a.attrelid='${namespace}.schema_version'::regclass and a.attnum>0 and not a.attisdropped),
  'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
  'parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1)),
  'source_rights',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,has_table_privilege($1,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_any_column_privilege($1,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')) order by c.oid) from pg_class c where c.oid=any(array['mobile_auth.sms_challenges'::regclass,'mobile_auth.sms_send_reservations'::regclass,'mobile_auth.native_login_reservations'::regclass]))
 )::text,'UTF8')),'hex') sha`,[role])).rows[0];if(!r?.sha)throw fail('SCHEMA_REQUIRED');return r.sha;
}
async function verify(tx:QueryExecutor){
 const marker=(await tx.query<{version:number;checksum:string;authority:string}>(`select version,checksum,authority from ${namespace}.schema_version`)).rows;
 if(marker.length!==1||marker[0]?.version!==1||marker[0]?.checksum!==checksum||marker[0]?.authority!==await authority(tx))throw fail('SCHEMA_CHANGED');await source(tx);
}
/** Explicit migration operator entry; neither API boot nor a source-code import installs it. */
export async function installMobileAuthMaintenance(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='20s'");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-auth-maintenance-v1',0))");
 await source(tx);
 if((await tx.query<{exists:boolean}>("select to_regnamespace($1) is not null exists",[namespace])).rows[0]?.exists){await verify(tx);return;}
 const roles=(await tx.query<{safe:boolean}>("select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1",[role])).rows;
 if(roles.length&&roles[0]?.safe!==true)throw fail('ROLE_UNSAFE');if(!roles.length)await tx.query(`create role ${role} nologin noinherit`);
 if((await tx.query<{unsafe:boolean}>("select exists(select 1 from unnest($2::text[]) name where has_table_privilege($1,name,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,name,'SELECT,INSERT,UPDATE,REFERENCES')) unsafe",[role,expected.map(r=>r.name)])).rows[0]?.unsafe)throw fail('ROLE_UNSAFE');
 await tx.query(sql);await tx.query(`insert into ${namespace}.schema_version values(1,$1,$2)`,[checksum,await authority(tx)]);await verify(tx);
});}
/** One bounded maintenance turn; there is no polling loop, input phone number, provider call,
 * public route or mutable retention duration. The scheduler is provisioned separately. */
export function createMobileAuthMaintenance(db:Database){return {async runOnce(signal:AbortSignal){
 signal.throwIfAborted();try{return await db.run(async tx=>{
  await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);await verify(tx);signal.throwIfAborted();
  const r=(await tx.query<{challenges:string;sms_quotas:string;native_quotas:string;more_due:boolean}>(`select * from ${namespace}.purge()`)).rows[0];if(!r||typeof r.more_due!=='boolean')throw fail('PROGRESS_INVALID');
  const number=(x:string)=>{const n=Number(x);if(!Number.isInteger(n)||n<0||n>1000)throw fail('PROGRESS_INVALID');return n;};signal.throwIfAborted();
  return {status:'expired-auth-data-purged' as const,challenges:number(r.challenges),smsQuotaRecords:number(r.sms_quotas),nativeQuotaRecords:number(r.native_quotas),moreDue:r.more_due};
 });}catch(e){if(e instanceof AccountErasureError)throw e;throw fail('UNCONFIRMED');}
 }};}
