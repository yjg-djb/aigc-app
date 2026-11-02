import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError,type AccountErasureClaim } from "../../context/account-erasure.ts";
import { readErasureCatalog,erasureCatalogDigest } from "./account-erasure-catalog.ts";
import { securityErasureSourceCatalog } from "./account-security-erasure-catalog.ts";
const role="ido_account_security_retention_worker",coordinator="ido_account_erasure_coordinator",fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_SECURITY_"+s);
const sql=`
create table account_erasure.security_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on account_erasure.security_schema from public;
create index account_security_expiry_scan on public.account_security_events(created_at,id);
create function account_erasure.security_context(owner uuid,phase text) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${coordinator}' and owner=nullif(current_setting('app.account_id',true),'')::uuid and exists(
 select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
 where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and p.identity_issuer=current_setting('app.erasure_issuer',true) and p.identity_subject=current_setting('app.erasure_subject',true) and d.status='executing' and j.next_step=phase and j.state='leased'
 and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.lease_until>clock_timestamp())
$$;
create function account_erasure.security_summary_valid(event text,summary jsonb) returns boolean language sql immutable set search_path=pg_catalog as $$
 select event in('profile.updated','preferences.updated','export.ready','deletion.scheduled','deletion.cancelled') and jsonb_typeof(summary)='object' and octet_length(summary::text)<=2048 and case
 when summary='{"accountErased":true}'::jsonb then true
 when event in('profile.updated','preferences.updated') then summary ? 'version' and summary-'version'='{}'::jsonb and jsonb_typeof(summary->'version')='number' and summary->>'version' ~ '^[1-9][0-9]{0,18}$'
 when event='export.ready' then summary ? 'job_id' and summary-'job_id'='{}'::jsonb and summary->>'job_id' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$'
 when event in('deletion.scheduled','deletion.cancelled') then summary ? 'request_id' and summary-array['request_id','scheduled_for']='{}'::jsonb and summary->>'request_id' ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and (not(summary ? 'scheduled_for') or (jsonb_typeof(summary->'scheduled_for')='string' and summary->>'scheduled_for' ~ '^20[0-9]{2}-(0[1-9]|1[0-2])-([0-2][0-9]|3[01])T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]{1,6})?Z$'))
 else false end
$$;
create function account_erasure.security_held(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select 1 from public.content_reports where (reporter_id=owner or assigned_to=owner) and status not in('resolved','dismissed'))
 or exists(select 1 from public.after_sale_requests where user_id=owner and status not in('resolved','rejected','cancelled','refunded','completed','exchanged','closed'))
 or exists(select 1 from public.orders where user_id=owner and status not in('completed','cancelled','refunded'))
$$;
create function account_erasure.security_guard_write() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$declare state text;begin
 if TG_OP='INSERT' then
  select account_status into state from public.profiles where id=NEW.user_id for key share;
  if not found or state not in('active','deletion_scheduled') then raise exception 'ACCOUNT_ERASURE_SECURITY_OWNER_FROZEN';end if;
  if NEW.subject_hash !~ '^[a-f0-9]{64}$' or not coalesce(account_erasure.security_summary_valid(NEW.event_type,NEW.summary),false) or NEW.summary='{"accountErased":true}'::jsonb then raise exception 'ACCOUNT_ERASURE_SECURITY_UNREVIEWED_PAYLOAD';end if;
  NEW.created_at:=clock_timestamp();return NEW;
 end if;
 if TG_OP='DELETE' and current_setting('role',true)='${role}' and OLD.created_at+interval '6 months'<=clock_timestamp() and not account_erasure.security_held(OLD.user_id) and coalesce(account_erasure.security_summary_valid(OLD.event_type,OLD.summary),false) and OLD.subject_hash ~ '^[a-f0-9]{64}$' then return OLD;end if;
 if TG_OP='UPDATE' and account_erasure.security_context(OLD.user_id,'database') and not account_erasure.security_held(OLD.user_id) and NEW.summary='{"accountErased":true}'::jsonb and (to_jsonb(NEW)-'summary')=(to_jsonb(OLD)-'summary') then return NEW;end if;
 raise exception 'ACCOUNT_ERASURE_SECURITY_MUTATION_FORBIDDEN';
end $$;
create trigger account_security_erasure_guard before insert or update or delete on public.account_security_events for each row execute function account_erasure.security_guard_write();
create function account_erasure.security_preflight(owner uuid,phase text) returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if phase not in('private_data','identity','database') or not account_erasure.security_context(owner,phase) then raise exception 'ACCOUNT_ERASURE_SECURITY_AUTHORITY_REQUIRED';end if;
 if exists(select 1 from public.account_security_events where user_id=owner and (subject_hash !~ '^[a-f0-9]{64}$' or not coalesce(account_erasure.security_summary_valid(event_type,summary),false))) then raise exception 'ACCOUNT_ERASURE_SECURITY_UNREVIEWED_PAYLOAD';end if;
 if account_erasure.security_held(owner) then raise exception 'ACCOUNT_ERASURE_SECURITY_CASE_REVIEW_REQUIRED';end if;
end $$;
create function account_erasure.security_minimize(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$declare remaining bigint;begin
 perform account_erasure.security_preflight(owner,'database');
 update public.account_security_events set summary='{"accountErased":true}'::jsonb where id in(select id from public.account_security_events where user_id=owner and summary<>'{"accountErased":true}'::jsonb order by id limit 100 for update);
 select count(*) into remaining from public.account_security_events where user_id=owner and summary<>'{"accountErased":true}'::jsonb;return remaining;
end $$;
create function account_erasure.security_verify_closed(owner uuid) returns void language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 perform account_erasure.security_preflight(owner,'database');
 if exists(select 1 from public.account_security_events where user_id=owner and summary<>'{"accountErased":true}'::jsonb) then raise exception 'ACCOUNT_ERASURE_SECURITY_PAYLOAD_REMAINS';end if;
end $$;
create function account_erasure.security_prune() returns table(removed bigint,held_due bigint) language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_SECURITY_AUTHORITY_REQUIRED';end if;
 with eligible as(select id from public.account_security_events where created_at+interval '6 months'<=clock_timestamp() and not account_erasure.security_held(user_id) and coalesce(account_erasure.security_summary_valid(event_type,summary),false) and subject_hash ~ '^[a-f0-9]{64}$' order by created_at,id limit 500 for update skip locked),purged as(delete from public.account_security_events where id in(select id from eligible) returning 1) select count(*) into removed from purged;
 select count(*) into held_due from(select 1 from public.account_security_events where created_at+interval '6 months'<=clock_timestamp() and (account_erasure.security_held(user_id) or not coalesce(account_erasure.security_summary_valid(event_type,summary),false) or subject_hash !~ '^[a-f0-9]{64}$') limit 501) held;return next;
end $$;
revoke all on function account_erasure.security_context(uuid,text),account_erasure.security_summary_valid(text,jsonb),account_erasure.security_held(uuid),account_erasure.security_guard_write(),account_erasure.security_preflight(uuid,text),account_erasure.security_minimize(uuid),account_erasure.security_verify_closed(uuid),account_erasure.security_prune() from public;
grant usage on schema account_erasure,public to ${role},${coordinator};grant select on account_erasure.security_schema to ${role},${coordinator};
grant execute on function account_erasure.security_prune() to ${role};grant execute on function account_erasure.security_preflight(uuid,text),account_erasure.security_minimize(uuid),account_erasure.security_verify_closed(uuid) to ${coordinator};
`;
const checksum=createHash("sha256").update(sql).digest("hex"),expected=erasureCatalogDigest(securityErasureSourceCatalog);
async function source(tx:QueryExecutor,installed:boolean){if(await readErasureCatalog(tx,{relations:['public.account_security_events'],referenceTargets:['public.account_security_events'],omittedTriggers:installed?[{relation:'public.account_security_events',name:'account_security_erasure_guard'}]:[]})!==expected)throw fail('CATALOG_CHANGED');}
async function authority(tx:QueryExecutor){await tx.query('set local search_path=pg_catalog');try{const row=(await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.proname) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'security_%'),
 'guard',(select jsonb_agg(jsonb_build_array(t.tgenabled,pg_get_triggerdef(t.oid,true))) from pg_trigger t where t.tgrelid='public.account_security_events'::regclass and t.tgname='account_security_erasure_guard'),
 'role',(select jsonb_agg(jsonb_build_array(rolname,rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication) order by rolname) from pg_roles where rolname=any($1::text[])),
 'parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$2)),
 'source_access',jsonb_build_array(has_table_privilege($2,'public.account_security_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_any_column_privilege($2,'public.account_security_events','SELECT,INSERT,UPDATE,REFERENCES')),
 'private',(select jsonb_build_array(c.relowner,c.relacl,(select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid)) from pg_class c where c.oid='account_erasure.security_schema'::regclass)
 )::text,'UTF8')),'hex') sha`),[[role,coordinator],role])).rows[0];if(!row?.sha)throw fail('SCHEMA_REQUIRED');return row.sha;}finally{await tx.query('set local search_path=public,pg_catalog');}}
async function verify(tx:QueryExecutor){const rows=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.security_schema where version=1')).rows;if(rows.length!==1||rows[0]?.checksum!==checksum||rows[0]?.authority!==await authority(tx))throw fail('SCHEMA_CHANGED');await source(tx,true);}
export async function installAccountSecurityErasure(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='3s';set local statement_timeout='30s'");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-security-erasure-v1',0))");
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.security_schema') is not null present")).rows[0]?.present){await verify(tx);return;}
 await source(tx,false);for(const name of [role,coordinator]){const rows=(await tx.query<{safe:boolean}>("select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1",[name])).rows;if(rows.length&&rows[0]?.safe!==true)throw fail('ROLE_UNSAFE');if(!rows.length)await tx.query(`create role ${name} nologin noinherit`);}
 if((await tx.query<{unsafe:boolean}>("select has_table_privilege($1,'public.account_security_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege($1,'public.account_security_events','SELECT,INSERT,UPDATE,REFERENCES') unsafe",[role])).rows[0]?.unsafe!==false)throw fail('ROLE_UNSAFE');
 await tx.query(sql);await tx.query('insert into account_erasure.security_schema values(1,$1,$2)',[checksum,await authority(tx)]);await verify(tx);
 });}
export function createPostgresAccountSecurityErasure(db:Database){
 async function run<T>(name:string,c:AccountErasureClaim|null,s:AbortSignal,work:(tx:QueryExecutor)=>Promise<T>){try{return await db.run(async tx=>{s.throwIfAborted();await tx.query(`set local role ${name};set local search_path=public,pg_catalog;set local timezone='UTC';set local lock_timeout='1s';set local statement_timeout='8s'`);await verify(tx);if(c)await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true),set_config('app.erasure_issuer',$4,true),set_config('app.erasure_subject',$5,true)",[c.userId,c.requestId,c.token,c.identity.issuer,c.identity.subject]);const result=await work(tx);s.throwIfAborted();return result;});}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_SECURITY_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail('STEP_UNCONFIRMED');}}
 return {
 preflight(c:AccountErasureClaim,s:AbortSignal){return run(coordinator,c,s,async tx=>{await tx.query('select account_erasure.security_preflight($1::uuid,$2)',[c.userId,c.nextStep]);});},
 verifyClosed(c:AccountErasureClaim,s:AbortSignal){if(c.nextStep!=='database')throw fail('PHASE_INVALID');return run(coordinator,c,s,async tx=>{await tx.query('select account_erasure.security_verify_closed($1::uuid)',[c.userId]);});},
 runBatch(c:AccountErasureClaim,s:AbortSignal){if(c.nextStep!=='database')throw fail('PHASE_INVALID');return run(coordinator,c,s,async tx=>{const n=Number((await tx.query<{n:string}>('select account_erasure.security_minimize($1::uuid) n',[c.userId])).rows[0]?.n);if(!Number.isSafeInteger(n)||n<0)throw fail('COUNT_INVALID');return {complete:n===0,remaining:n};});},
 prune(s:AbortSignal){return run(role,null,s,async tx=>{const row=(await tx.query<{removed:string;held_due:string}>('select * from account_erasure.security_prune()')).rows[0];const removed=Number(row?.removed),held=Number(row?.held_due);if(!Number.isSafeInteger(removed)||removed<0||removed>500||!Number.isSafeInteger(held)||held<0||held>501)throw fail('COUNT_INVALID');return {removed,heldDueAtLeast:held,reviewRequired:held>0};});}
 };
}
