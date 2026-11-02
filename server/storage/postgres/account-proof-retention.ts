import {createHash} from 'node:crypto';
import type {Database,QueryExecutor} from '../../core/database.ts';
import {AccountErasureError} from '../../context/account-erasure.ts';
import {canonicalErasurePrivilegeSql} from './account-erasure-privilege-sql.ts';
const role='ido_account_proof_retention_worker',fail=(s:string)=>new AccountErasureError('ACCOUNT_ERASURE_PROOF_'+s);
// Fixed child-first list. This is evidence metadata only, never a guessed source/file purge.
const tables=['case_owners','operational_calls','operational_reviews','operational_batches','auxiliary_legacy_sources','auxiliary_batches','photo_objects','photo_batches','artifact_objects','artifact_batches','purchase_objects','purchase_batches','history_batches','personal_batches','content_batches','database_batches','case_batches','purchase_independent_plans','coordinator_reviews'] as const;
const sql=`
create table account_erasure.proof_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.proof_sweep(singleton boolean primary key check(singleton),last_at timestamptz not null default 'epoch',last_owner uuid not null default '00000000-0000-0000-0000-000000000000');
insert into account_erasure.proof_sweep(singleton) values(true);
revoke all on account_erasure.proof_schema,account_erasure.proof_sweep from public;
-- 367 days exceeds the independently signed journal's maximum 365-day backup
-- window plus its one-day expiry margin. A live retention purpose always wins.
create function account_erasure.proof_owner_eligible(owner uuid) returns boolean language plpgsql stable security definer set search_path=pg_catalog,public as $$declare c record;begin
 if not exists(select 1 from public.profiles where id=owner and account_status='deleted' and identity_issuer is null and identity_subject is null and email is null and display_name='') then return false;end if;
 select * into c from account_erasure.coordinator_completions where owner_id=owner order by completed_at desc,request_id desc limit 1;
 if not found or c.completed_at+interval '367 days'>clock_timestamp() then return false;end if;
 if exists(select 1 from account_erasure.jobs where user_id=owner and state not in('completed','restore_superseded'))
 or exists(select 1 from public.account_deletion_requests where user_id=owner and status not in('completed','cancelled'))
 or exists(select 1 from public.account_security_events where user_id=owner)
 or exists(select 1 from account_erasure.purchase_retained_orders where owner_id=owner)
 or exists(select 1 from account_erasure.purchase_retained_versions where owner_id=owner)
 or exists(select 1 from account_erasure.case_owners q join account_erasure.case_sources s using(relation,source_id) where q.owner_id=owner and s.expired_at is null)
 or exists(select 1 from account_erasure.operational_calls q join ai_operations.calls x on x.capability=q.capability and account_erasure.operational_intent_digest(x.intent)=q.intent_sha256 where q.owner_id=owner)
 or exists(select 1 from account_erasure.operational_reviews q join public.ai_agent_safety_reviews x on x.data_id=q.data_id where q.owner_id=owner)
 or exists(select 1 from account_erasure.restore_owners where owner_id=owner and (not root_complete or created_at+interval '367 days'>clock_timestamp()))
 then return false;end if;
 return account_erasure.coordinator_completion_proven(owner,c.request_id,c.plan_sha256);
end $$;
create function account_erasure.proof_delete_allowed(request uuid) returns boolean language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 return (select current_setting('role',true)='${role}' and exists(select 1 from account_erasure.jobs j join public.profiles p on p.id=j.user_id
 where j.request_id=request and j.user_id=nullif(current_setting('app.proof_owner',true),'')::uuid and j.state in('completed','restore_superseded') and p.account_status='deleted' and p.identity_issuer is null and p.identity_subject is null
 and exists(select 1 from account_erasure.coordinator_completions c where c.owner_id=p.id and c.completed_at+interval '367 days'<=clock_timestamp())
 and not exists(select 1 from account_erasure.coordinator_completions c where c.owner_id=p.id and c.completed_at+interval '367 days'>clock_timestamp())));
end $$;
create function account_erasure.proof_prune() returns table(removed_rows bigint,completed_owners bigint) language plpgsql security definer set search_path=pg_catalog,public as $$declare owner uuid;t text;n bigint;leftover boolean;extra text;final_request uuid;candidates uuid[];times timestamptz[];cursor_at timestamptz;cursor_owner uuid;candidate uuid;orphan_snapshot text;orphan_owner uuid;begin
 if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_PROOF_AUTHORITY_REQUIRED';end if;
 removed_rows:=0;completed_owners:=0;
 -- The backup can predate the entire profile. A root already proved absent there
 -- has no coordinator FK; keep it until the same backup margin, and require every
 -- original object to have actual absence confirmation rather than a future hold.
 select o.snapshot_sha256,o.owner_id into orphan_snapshot,orphan_owner from account_erasure.restore_owners o where not o.profile_present and o.root_complete and o.created_at+interval '367 days'<=clock_timestamp()
 and not exists(select 1 from public.profiles p where p.id=o.owner_id)
 and not exists(select 1 from account_erasure.restore_objects x where x.snapshot_sha256=o.snapshot_sha256 and x.owner_id=o.owner_id and (x.confirmed_at is null or x.retained_until>clock_timestamp()))
 order by o.created_at,o.snapshot_sha256,o.owner_id limit 1 for update of o skip locked;
 if orphan_owner is not null then
  delete from account_erasure.restore_objects where ctid in(select x.ctid from account_erasure.restore_objects x where x.snapshot_sha256=orphan_snapshot and x.owner_id=orphan_owner order by x.object_index limit 100);get diagnostics n=row_count;removed_rows:=removed_rows+n;
  delete from account_erasure.restore_owners o where o.snapshot_sha256=orphan_snapshot and o.owner_id=orphan_owner and not exists(select 1 from account_erasure.restore_objects x where x.snapshot_sha256=o.snapshot_sha256 and x.owner_id=o.owner_id);get diagnostics n=row_count;removed_rows:=removed_rows+n;
 end if;
 -- Cursor moves past held owners; twenty old disputes cannot starve every later account.
 select x.last_at,x.last_owner into cursor_at,cursor_owner from account_erasure.proof_sweep x where singleton for update;
 select array_agg(q.owner_id order by q.last_at,q.owner_id),array_agg(q.last_at order by q.last_at,q.owner_id) into candidates,times from (select owner_id,max(completed_at) last_at from account_erasure.coordinator_completions group by owner_id having max(completed_at)+interval '367 days'<=clock_timestamp() and (max(completed_at),owner_id)>(cursor_at,cursor_owner) order by max(completed_at),owner_id limit 20) q;
 if candidates is null then update account_erasure.proof_sweep set last_at='epoch',last_owner='00000000-0000-0000-0000-000000000000' where singleton;return next;return;end if;
 update account_erasure.proof_sweep set last_at=times[array_length(times,1)],last_owner=candidates[array_length(candidates,1)] where singleton;
 foreach candidate in array candidates loop if account_erasure.proof_owner_eligible(candidate) then owner:=candidate;exit;end if;end loop;
 if owner is null then return next;return;end if;
 perform 1 from public.profiles where id=owner and account_status='deleted' for update;
 if not account_erasure.proof_owner_eligible(owner) then return next;return;end if;
 perform set_config('app.proof_owner',owner::text,true);
 -- Historical restore rows are independent of business FKs. They are eligible only
 -- after a proved root closure and the same maximum backup safety interval.
 delete from account_erasure.restore_objects where ctid in(select x.ctid from account_erasure.restore_objects x join account_erasure.restore_owners o using(snapshot_sha256,owner_id) where o.owner_id=owner and o.root_complete and o.created_at+interval '367 days'<=clock_timestamp() order by x.snapshot_sha256,x.object_index limit 100);
 get diagnostics n=row_count;removed_rows:=removed_rows+n;
 delete from account_erasure.restore_owners o where o.owner_id=owner and o.root_complete and not exists(select 1 from account_erasure.restore_objects x where x.snapshot_sha256=o.snapshot_sha256 and x.owner_id=o.owner_id);get diagnostics n=row_count;removed_rows:=removed_rows+n;
 foreach t in array array[${tables.map(t=>"'"+t+"'").join(',')}] loop
  extra:=case t when 'auxiliary_batches' then ' and not exists(select 1 from account_erasure.auxiliary_legacy_sources c where c.request_id=x.request_id)' when 'photo_batches' then ' and not exists(select 1 from account_erasure.photo_objects c where c.request_id=x.request_id)' when 'artifact_batches' then ' and not exists(select 1 from account_erasure.artifact_objects c where c.request_id=x.request_id)' when 'purchase_batches' then ' and not exists(select 1 from account_erasure.purchase_objects c where c.request_id=x.request_id)' else '' end;
  execute format('delete from account_erasure.%I where ctid in(select x.ctid from account_erasure.%I x join account_erasure.jobs j on j.request_id=x.request_id where j.user_id=$1%s order by x.request_id,x.ctid limit 100)',t,t,extra) using owner;
  get diagnostics n=row_count;removed_rows:=removed_rows+n;
 end loop;
 -- A shared expired case is removed only after its final proof owner has expired.
 delete from account_erasure.case_sources s where ctid in(select x.ctid from account_erasure.case_sources x where x.expired_at is not null and x.privacy_payload='{}'::jsonb and not exists(select 1 from account_erasure.case_owners q where q.relation=x.relation and q.source_id=x.source_id) order by x.relation,x.source_id limit 100);get diagnostics n=row_count;removed_rows:=removed_rows+n;
 leftover:=exists(select 1 from account_erasure.restore_owners where owner_id=owner);
 foreach t in array array[${tables.map(t=>"'"+t+"'").join(',')}] loop
  execute format('select exists(select 1 from account_erasure.%I x join account_erasure.jobs j on j.request_id=x.request_id where j.user_id=$1)',t) into leftover using owner;
  if leftover then return next;return;end if;
 end loop;
 if exists(select 1 from account_erasure.restore_owners where owner_id=owner) then return next;return;end if;
 select request_id into final_request from account_erasure.coordinator_completions where owner_id=owner order by completed_at desc,request_id desc limit 1;
 delete from account_erasure.coordinator_completions where request_id in(select request_id from account_erasure.coordinator_completions where owner_id=owner and request_id<>final_request order by request_id limit 100);get diagnostics n=row_count;removed_rows:=removed_rows+n;
 delete from account_erasure.jobs where request_id in(select request_id from account_erasure.jobs j where j.user_id=owner and j.request_id<>final_request and not exists(select 1 from account_erasure.coordinator_completions c where c.request_id=j.request_id) order by j.request_id limit 100);get diagnostics n=row_count;removed_rows:=removed_rows+n;
 delete from public.account_deletion_requests where id in(select id from public.account_deletion_requests d where d.user_id=owner and d.id<>final_request and d.status in('completed','cancelled') and not exists(select 1 from account_erasure.jobs j where j.request_id=d.id) order by d.id limit 100);get diagnostics n=row_count;removed_rows:=removed_rows+n;
 if exists(select 1 from account_erasure.jobs where user_id=owner and request_id<>final_request) or exists(select 1 from public.account_deletion_requests where user_id=owner and id<>final_request) then return next;return;end if;
 delete from account_erasure.coordinator_completions where request_id=final_request;
 delete from account_erasure.jobs where request_id=final_request;
 delete from public.account_deletion_requests where id=final_request;removed_rows:=removed_rows+3;
 completed_owners:=1;return next;
end $$;
revoke all on function account_erasure.proof_owner_eligible(uuid),account_erasure.proof_delete_allowed(uuid),account_erasure.proof_prune() from public;
grant usage on schema account_erasure,public to ${role};grant select on account_erasure.proof_schema to ${role};
grant execute on function account_erasure.proof_prune(),account_erasure.proof_delete_allowed(uuid) to ${role};
`;
const checksum=createHash('sha256').update(sql).digest('hex');
async function authority(tx:QueryExecutor){await tx.query('set local search_path=pg_catalog');try{return (await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p where p.pronamespace='account_erasure'::regnamespace),
 'private',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity,
 (select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
 (select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid),
 (select jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgname) from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal)) order by c.relname) from pg_class c where c.relnamespace='account_erasure'::regnamespace and c.relkind='r'),
 'source',(select jsonb_agg(jsonb_build_array(c.relowner,c.relacl)) from pg_class c where c.oid='public.account_deletion_requests'::regclass),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication,(select jsonb_agg(pg_get_userbyid(roleid) order by roleid) from pg_auth_members where member=r.oid)) from pg_roles r where rolname='${role}')
 )::text,'UTF8')),'hex') sha`))).rows[0]?.sha;}finally{await tx.query('set local search_path=public,pg_catalog');}}
async function verify(tx:QueryExecutor){const r=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.proof_schema where version=1')).rows;if(r.length!==1||r[0]?.checksum!==checksum||r[0].authority==='pending'||r[0].authority!==await authority(tx))throw fail('SCHEMA_CHANGED');}
/** Offline two-phase installation: definitions before coordinator fingerprints; seal only
 * after ALL owning modules/object enumeration exist. This never admits a live worker. */
export async function installAccountProofRetention(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local statement_timeout='30s';select pg_advisory_xact_lock(hashtextextended('account-proof-retention-v1',0))");
 if((await tx.query<{yes:boolean}>("select to_regclass('account_erasure.proof_schema') is not null yes")).rows[0]?.yes){await verify(tx);return;}
 const r=(await tx.query<{safe:boolean}>(`select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname='${role}'`)).rows;
 if(r.length&&r[0]?.safe!==true)throw fail('ROLE_UNSAFE');if(!r.length)await tx.query(`create role ${role} nologin noinherit`);
 await tx.query(sql);await tx.query("insert into account_erasure.proof_schema values(1,$1,'pending')",[checksum]);
});}
export async function sealAccountProofRetention(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=pg_catalog;set local statement_timeout='30s'");const r=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.proof_schema where version=1 for update')).rows;
 if(r.length!==1||r[0]?.checksum!==checksum)throw fail('SCHEMA_CHANGED');
 if(r[0].authority!=='pending'){await verify(tx);return;}
 if(!(await tx.query<{yes:boolean}>("select to_regclass('account_erasure.coordinator_schema') is not null and to_regclass('account_erasure.object_plan_schema') is not null and not exists(select 1 from account_erasure.jobs) yes")).rows[0]?.yes)throw fail('OFFLINE_EMPTY_INSTALL_REQUIRED');
 await tx.query('update account_erasure.proof_schema set authority=$1 where version=1',[await authority(tx)]);await verify(tx);
});}
export function createPostgresAccountProofRetention(db:Database){return {async prune(s:AbortSignal){try{return await db.run(async tx=>{
 s.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local timezone='UTC';set local statement_timeout='15s';set local lock_timeout='2s'`);await verify(tx);
 const r=(await tx.query<{removed_rows:string;completed_owners:string}>('select * from account_erasure.proof_prune()')).rows[0],removed=Number(r?.removed_rows),owners=Number(r?.completed_owners);
 if(!Number.isSafeInteger(removed)||removed<0||!Number.isSafeInteger(owners)||owners<0||owners>1)throw fail('COUNT_INVALID');s.throwIfAborted();return {removedRows:removed,completedOwners:owners};
 });}catch(e){if(e instanceof AccountErasureError)throw e;throw fail('CLEANUP_UNCONFIRMED');}}};}
