import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError,type AccountErasureClaim } from "../../context/account-erasure.ts";
import { captureErasureObject,type AccountErasureObjectSnapshot } from "../../context/account-erasure-object-plan.ts";
import { verifyAccountArtifactErasureSchema } from "./account-artifact-erasure-schema.ts";
import { verifyPurchaseAuthority,verifyPurchaseSourceCatalog } from "./account-purchase-erasure-schema.ts";
const role="ido_account_object_plan_worker",fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_OBJECT_PLAN_"+s);
export const erasureObjectCursor=(o:AccountErasureObjectSnapshot)=>[o.kind,o.resourceId,o.storageIdentity,o.objectKey].join(":");
const sql=`
create table account_erasure.object_plan_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on account_erasure.object_plan_schema from public;
create function account_erasure.object_plan_rows(owner uuid,after_key text) returns table(cursor text,descriptor jsonb) language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' or owner is distinct from nullif(current_setting('app.account_id',true),'')::uuid or length(after_key)>2048 or not exists(
  select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
  where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing' and j.next_step='private_data' and j.state='leased'
  and j.lease_until>clock_timestamp() and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid)
 then raise exception 'ACCOUNT_ERASURE_OBJECT_PLAN_AUTHORITY_REQUIRED';end if;
 return query with objects as(
  select case q.kind when 'original' then 'photo_original' else 'photo_quarantine' end kind,m.id resource_id,m.storage_identity,q.key object_key,
   jsonb_build_object('kind',case q.kind when 'original' then 'photo_original' else 'photo_quarantine' end,'resourceId',m.id,'objectKey',q.key,'storageIdentity',m.storage_identity,'sourceSha256',encode(sha256(convert_to(m.source_json,'UTF8')),'hex')) descriptor
  from public.ai_personal_try_on_media m cross join lateral(values('original',m.object_key),('quarantine',m.quarantine_key)) q(kind,key) where m.owner_id=owner
  union all
  select s.kind,s.resource_id,s.storage_identity,s.object_key,
   case when s.valid then jsonb_build_object('kind',s.kind,'resourceId',s.resource_id,'objectKey',s.object_key,'storageIdentity',s.storage_identity,'sourceSha256',s.source_sha256) else '{}'::jsonb end
  from account_erasure.artifact_sources(owner) s
  union all
  select case when r.version_id is null then 'purchase_copy' else 'retained_copy' end,v.id,(account_erasure.purchase_copy(v)->>'storageIdentity'),(account_erasure.purchase_copy(v)->>'objectKey'),
   jsonb_build_object('kind',case when r.version_id is null then 'purchase_copy' else 'retained_copy' end,'resourceId',v.id,'objectKey',account_erasure.purchase_copy(v)->>'objectKey','storageIdentity',account_erasure.purchase_copy(v)->>'storageIdentity','sourceSha256',v.source_sha256,'copy',account_erasure.purchase_copy(v))
    ||case when r.version_id is null then '{}'::jsonb else jsonb_build_object('retainUntil',to_char(to_timestamp(ceil(extract(epoch from r.retain_until)*1000)/1000) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) end
  from public.designer_purchase_versions v left join account_erasure.purchase_retained_versions r on r.version_id=v.id and r.owner_id=v.user_id and r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid where v.user_id=owner
  union all
  select 'retained_copy',r.version_id,r.copy_json::jsonb->>'storageIdentity',r.copy_json::jsonb->>'objectKey',
   jsonb_build_object('kind','retained_copy','resourceId',r.version_id,'objectKey',r.copy_json::jsonb->>'objectKey','storageIdentity',r.copy_json::jsonb->>'storageIdentity','sourceSha256',r.source_sha256,'copy',r.copy_json::jsonb,'retainUntil',to_char(to_timestamp(ceil(extract(epoch from r.retain_until)*1000)/1000) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
  from account_erasure.purchase_retained_versions r where r.owner_id=owner and r.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and not exists(select 1 from public.designer_purchase_versions v where v.id=r.version_id)
 ),ordered as(select o.kind||':'||o.resource_id::text||':'||o.storage_identity||':'||o.object_key key,o.descriptor from objects o)
 select o.key,o.descriptor from ordered o where o.key collate "C">after_key collate "C" order by o.key collate "C" limit 100;
end $$;
revoke all on function account_erasure.object_plan_rows(uuid,text) from public;
grant usage on schema account_erasure,public to ${role};grant select on account_erasure.object_plan_schema to ${role};grant execute on function account_erasure.object_plan_rows(uuid,text) to ${role};
`;
const checksum=createHash("sha256").update(sql).digest("hex");
async function authority(tx:QueryExecutor){await tx.query("set local search_path=pg_catalog");try{
 const r=(await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p where p.oid=any(array['account_erasure.object_plan_rows(uuid,text)'::regprocedure,'account_erasure.artifact_sources(uuid)'::regprocedure,'account_erasure.purchase_copy(public.designer_purchase_versions)'::regprocedure])),
 'private',(select jsonb_build_array(relowner,relacl,
 (select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
 (select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid)) from pg_class c where oid='account_erasure.object_plan_schema'::regclass),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
 'parents',(select jsonb_agg(rolname order by rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1)),
 'source_writes',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_any_column_privilege($1,c.oid,'INSERT,UPDATE,REFERENCES')) order by c.oid::regclass::text) from pg_class c where c.relkind in('r','p') and c.relnamespace not in('pg_catalog'::regnamespace,'information_schema'::regnamespace))
 )::text,'UTF8')),'hex') sha`),[role])).rows[0];if(!r?.sha)throw fail("SCHEMA_REQUIRED");return r.sha;
 }finally{await tx.query("set local search_path=public,pg_catalog");}}
async function verify(tx:QueryExecutor){const rows=(await tx.query<{checksum:string;authority:string}>("select checksum,authority from account_erasure.object_plan_schema where version=1")).rows;
 if(rows.length!==1||rows[0]?.checksum!==checksum||rows[0]?.authority!==await authority(tx))throw fail("SCHEMA_CHANGED");}
export async function installAccountErasureObjectPlan(db:Database){await db.run(async tx=>{
 await tx.query("set local lock_timeout='3s';set local statement_timeout='30s';set local search_path=public,pg_catalog");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-object-plan-v1',0))");
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.object_plan_schema') is not null present")).rows[0]?.present){await verify(tx);return;}
 await verifyAccountArtifactErasureSchema(tx);await verifyPurchaseAuthority(tx);await verifyPurchaseSourceCatalog(tx,true);
 const prior=(await tx.query<{safe:boolean}>("select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1",[role])).rows;
 if(prior.length&&prior[0]?.safe!==true)throw fail("ROLE_UNSAFE");if(!prior.length)await tx.query(`create role ${role} nologin noinherit`);
 if((await tx.query<{unsafe:boolean}>("select exists(select 1 from pg_class c where c.relkind in('r','p') and c.relnamespace not in('pg_catalog'::regnamespace,'information_schema'::regnamespace) and (has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,c.oid,'INSERT,UPDATE,REFERENCES'))) unsafe",[role])).rows[0]?.unsafe!==false)throw fail("ROLE_UNSAFE");
 await tx.query(sql);await tx.query("insert into account_erasure.object_plan_schema values(1,$1,$2)",[checksum,await authority(tx)]);await verify(tx);
 });}
/** Read-only metadata enumeration under an exact live deletion lease; no raw images/prompts/phone. */
export function createPostgresAccountErasureObjectPlan(db:Database){return {async page(c:AccountErasureClaim,after:string,signal:AbortSignal):Promise<readonly AccountErasureObjectSnapshot[]>{
 if(c.nextStep!=="private_data"||typeof after!=="string"||after.length>2048)throw fail("CLAIM_INVALID");
 try{return await db.run(async tx=>{signal.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);
  await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);await verify(tx);
  const rows=(await tx.query<{cursor:string;descriptor:AccountErasureObjectSnapshot}>("select * from account_erasure.object_plan_rows($1::uuid,$2)",[c.userId,after])).rows;
  if(rows.length>100)throw fail("PAGE_INVALID");let previous=after;return rows.map(r=>{const o=captureErasureObject(r.descriptor,c.userId),cursor=erasureObjectCursor(o);if(cursor!==r.cursor||cursor<=previous)throw fail("PAGE_INVALID");previous=cursor;return o;});
 });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_OBJECT_PLAN_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail("STEP_UNCONFIRMED");}
 }};}
