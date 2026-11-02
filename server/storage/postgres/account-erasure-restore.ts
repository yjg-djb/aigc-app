import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import {createHash} from "node:crypto";
import type {Database,QueryExecutor} from "../../core/database.ts";
import {AccountErasureError,type AccountErasureIdentity} from "../../context/account-erasure.ts";
import {privateResultId} from "../../context/ai-private-result.ts";
const role='ido_account_erasure_restore_worker',coordinator='ido_account_erasure_coordinator';
const fail=(s:string)=>new AccountErasureError('ACCOUNT_ERASURE_RESTORE_'+s);
const digest=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
export interface RestoreOwner {
 readonly snapshotSha256:string;readonly userId:string;readonly replayRequestId:string;
 readonly sourceManifestSha256:string;readonly expectedObjects:number;readonly identity:AccountErasureIdentity;
}
const sql=`
create table account_erasure.restore_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.restore_owners(
 snapshot_sha256 text not null check(snapshot_sha256~'^[a-f0-9]{64}$'),owner_id uuid not null,replay_request uuid not null unique,
 manifest_sha256 text not null check(manifest_sha256~'^[a-f0-9]{64}$'),identity_sha256 text not null check(identity_sha256~'^[a-f0-9]{64}$'),
 expected_objects integer not null check(expected_objects between 0 and 409600),profile_present boolean not null,
 objects_complete boolean not null default false,root_complete boolean not null default false,scan_cursor integer not null default 0 check(scan_cursor>=0),next_check_at timestamptz not null default clock_timestamp(),created_at timestamptz not null default clock_timestamp(),
 primary key(snapshot_sha256,owner_id)
);
create table account_erasure.restore_objects(
 snapshot_sha256 text not null,owner_id uuid not null,object_index integer not null check(object_index>=0),object_sha256 text not null check(object_sha256~'^[a-f0-9]{64}$'),
 first_at timestamptz,confirmed_at timestamptz,retained_until timestamptz,
 primary key(snapshot_sha256,owner_id,object_index),unique(snapshot_sha256,owner_id,object_sha256),foreign key(snapshot_sha256,owner_id) references account_erasure.restore_owners,
 check(confirmed_at is null or first_at is not null and confirmed_at>=first_at+interval '5 minutes')
);
revoke all on account_erasure.restore_schema,account_erasure.restore_owners,account_erasure.restore_objects from public;
-- ALLOW_CONNECTIONS=false is set by the DBA from a DIFFERENT database after this
-- worker connects. The sole already-established session survives; new API, replica
-- and operator connections cannot enter. This capability never opens connections.
create function account_erasure.restore_gate() returns void language plpgsql stable security definer set search_path=pg_catalog as $$begin
 if current_setting('role',true) not in('${role}','${coordinator}','ido_account_erasure_worker') or pg_is_in_recovery()
 or (select datallowconn from pg_database where datname=current_database()) is distinct from false
 or exists(select 1 from pg_stat_activity where datname=current_database() and pid<>pg_backend_pid())
 or exists(select 1 from pg_prepared_xacts where database=current_database())
 then raise exception 'ACCOUNT_ERASURE_RESTORE_ISOLATION_REQUIRED';end if;
end $$;
-- Normal applications retain their original delay. Only a fresh replay request,
-- bound to independently validated old work and completed orphan proofs in a truly
-- closed database, uses this different authority; no timestamp is backdated.
create function account_erasure.restore_execution_allowed(request uuid,owner uuid) returns boolean language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 if current_setting('role',true)<>'ido_account_erasure_worker' or not exists(select 1 from account_erasure.restore_owners where replay_request=request and owner_id=owner and profile_present and objects_complete and not root_complete) then return false;end if;
 perform account_erasure.restore_gate();return true;
end $$;
create function account_erasure.restore_prepare(snapshot text,owner uuid,replay uuid,manifest text,identity_hash text,expected integer,issuer text,subject text) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$declare p public.profiles;prior account_erasure.restore_owners;begin
 perform account_erasure.restore_gate();
 if current_setting('role',true)<>'${role}' or snapshot !~ '^[a-f0-9]{64}$' or manifest !~ '^[a-f0-9]{64}$' or identity_hash !~ '^[a-f0-9]{64}$' or expected not between 0 and 409600 or issuer is null or subject is null then raise exception 'ACCOUNT_ERASURE_RESTORE_BINDING_INVALID';end if;
 select * into prior from account_erasure.restore_owners where snapshot_sha256=snapshot and owner_id=owner for update;
 if found then if prior.replay_request<>replay or prior.manifest_sha256<>manifest or prior.identity_sha256<>identity_hash or prior.expected_objects<>expected then raise exception 'ACCOUNT_ERASURE_RESTORE_SOURCE_CHANGED';end if;return prior.profile_present;end if;
 select * into p from public.profiles where id=owner for update;
 if found then
  if p.account_domain<>'consumer' or not coalesce((p.identity_issuer=issuer and p.identity_subject=subject) or (p.account_status='deleted' and p.identity_issuer is null and p.identity_subject is null),false)
  then raise exception 'ACCOUNT_ERASURE_RESTORE_IDENTITY_CONFLICT';end if;
  if exists(select 1 from public.account_roles where user_id=owner and active and role<>'consumer') or exists(select 1 from public.stores where owner_id=owner) then raise exception 'ACCOUNT_ERASURE_MANAGEMENT_TRANSFER_REQUIRED';end if;
  -- Preserve prior receipts and proof rows under their original request. Superseded is
  -- explicit, never a fabricated successful completion for the restored data.
  update account_erasure.jobs set state='restore_superseded',token=null,lease_until=null,error_code='ACCOUNT_ERASURE_RESTORE_SUPERSEDED',updated_at=clock_timestamp() where user_id=owner and state<>'completed';
  update public.account_deletion_requests set status='failed',version=version+1,updated_at=clock_timestamp() where user_id=owner and status in('scheduled','executing');
  update public.profiles set account_status='deletion_executing',identity_issuer=issuer,identity_subject=subject,updated_at=clock_timestamp() where id=owner;
  insert into public.account_deletion_requests(id,user_id,subject_hash,status,scheduled_for) values(replay,owner,identity_hash,'executing',clock_timestamp());
  insert into account_erasure.jobs(request_id,user_id,next_step,state) values(replay,owner,'private_data','ready');
 end if;
 insert into account_erasure.restore_owners(snapshot_sha256,owner_id,replay_request,manifest_sha256,identity_sha256,expected_objects,profile_present) values(snapshot,owner,replay,manifest,identity_hash,expected,p.id is not null);
 return p.id is not null;
end $$;
create function account_erasure.restore_waiting(request uuid) returns boolean language sql stable security definer set search_path=pg_catalog,account_erasure as $$select exists(select 1 from restore_owners where replay_request=request and not objects_complete)$$;
create function account_erasure.restore_pending(snapshot text,owner uuid) returns table(scan_cursor integer,next_check_at timestamptz,objects_complete boolean,root_complete boolean,profile_present boolean,job_state text,job_error text) language plpgsql stable security definer set search_path=pg_catalog,public as $$begin
 perform account_erasure.restore_gate();if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RESTORE_AUTHORITY_REQUIRED';end if;
 return query select o.scan_cursor,o.next_check_at,o.objects_complete,o.root_complete,o.profile_present,j.state,j.error_code from account_erasure.restore_owners o left join account_erasure.jobs j on j.request_id=o.replay_request and j.user_id=o.owner_id where o.snapshot_sha256=snapshot and o.owner_id=owner;
end $$;
create function account_erasure.restore_observe(snapshot text,owner uuid,ordinal integer,object_hash text,retain_until timestamptz) returns void language plpgsql security definer set search_path=pg_catalog,public as $$declare prior account_erasure.restore_objects;begin
 perform account_erasure.restore_gate();if current_setting('role',true)<>'${role}' or object_hash !~ '^[a-f0-9]{64}$' then raise exception 'ACCOUNT_ERASURE_RESTORE_AUTHORITY_REQUIRED';end if;
 perform 1 from account_erasure.restore_owners where snapshot_sha256=snapshot and owner_id=owner and not objects_complete and scan_cursor=ordinal and next_check_at<=clock_timestamp() and ordinal<expected_objects for update;if not found then raise exception 'ACCOUNT_ERASURE_RESTORE_PHASE_INVALID';end if;
 if retain_until is not null and (not isfinite(retain_until) or retain_until<=clock_timestamp()) then raise exception 'ACCOUNT_ERASURE_RESTORE_RETENTION_INVALID';end if;
 select * into prior from account_erasure.restore_objects where snapshot_sha256=snapshot and owner_id=owner and object_index=ordinal for update;
 if found then
  if prior.retained_until is distinct from retain_until or prior.object_sha256<>object_hash then raise exception 'ACCOUNT_ERASURE_RESTORE_RETENTION_CHANGED';end if;
  if retain_until is null and prior.first_at+interval '5 minutes'<=clock_timestamp() then update account_erasure.restore_objects set confirmed_at=coalesce(confirmed_at,clock_timestamp()) where snapshot_sha256=snapshot and owner_id=owner and object_index=ordinal;end if;
 else
  if (select count(*) from account_erasure.restore_objects where snapshot_sha256=snapshot and owner_id=owner)>=(select expected_objects from account_erasure.restore_owners where snapshot_sha256=snapshot and owner_id=owner) then raise exception 'ACCOUNT_ERASURE_RESTORE_OBJECT_COUNT_CHANGED';end if;
  insert into account_erasure.restore_objects values(snapshot,owner,ordinal,object_hash,case when retain_until is null then clock_timestamp() end,null,retain_until);
 end if;
 update account_erasure.restore_owners set scan_cursor=scan_cursor+1 where snapshot_sha256=snapshot and owner_id=owner;
end $$;
create function account_erasure.restore_finish_objects(snapshot text,owner uuid) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$declare n bigint;begin
 perform account_erasure.restore_gate();if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RESTORE_AUTHORITY_REQUIRED';end if;
 select count(*) into n from account_erasure.restore_objects where snapshot_sha256=snapshot and owner_id=owner and (confirmed_at is not null or retained_until>clock_timestamp());
 update account_erasure.restore_owners set objects_complete=true where snapshot_sha256=snapshot and owner_id=owner and expected_objects=n;if found then return true;end if;
 update account_erasure.restore_owners set scan_cursor=0,next_check_at=greatest(clock_timestamp()+interval '1 second',coalesce((select min(first_at+interval '5 minutes') from account_erasure.restore_objects where snapshot_sha256=snapshot and owner_id=owner and confirmed_at is null and retained_until is null),clock_timestamp()+interval '10 seconds')) where snapshot_sha256=snapshot and owner_id=owner;
 return false;
end $$;
create function account_erasure.restore_finish_root(snapshot text,owner uuid,request uuid,plan text) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$declare present boolean;begin
 perform account_erasure.restore_gate();if current_setting('role',true)<>'${coordinator}' then raise exception 'ACCOUNT_ERASURE_RESTORE_AUTHORITY_REQUIRED';end if;
 select profile_present into present from account_erasure.restore_owners where snapshot_sha256=snapshot and owner_id=owner and replay_request=request and objects_complete for update;if not found then return false;end if;
 if present and not account_erasure.coordinator_completion_proven(owner,request,plan) then return false;end if;
 if not present and exists(select 1 from public.profiles where id=owner) then raise exception 'ACCOUNT_ERASURE_RESTORE_PROFILE_REAPPEARED';end if;
 update account_erasure.restore_owners set root_complete=true where snapshot_sha256=snapshot and owner_id=owner;return true;
end $$;
create function account_erasure.restore_retained_copy(owner uuid,version uuid,source text,object_key text,store text) returns timestamptz language plpgsql stable security definer set search_path=pg_catalog,public as $$declare until_at timestamptz;begin
 perform account_erasure.restore_gate();if current_setting('role',true)<>'${role}' then raise exception 'ACCOUNT_ERASURE_RESTORE_AUTHORITY_REQUIRED';end if;
 select max(v.retain_until) into until_at from account_erasure.purchase_retained_versions v where v.owner_id=owner and v.version_id=version and v.source_sha256=source and v.copy_json::jsonb->>'objectKey'=object_key and v.copy_json::jsonb->>'storageIdentity'=store and v.copy_erased_at is null;
 if exists(select 1 from public.designer_order_deliveries where design_version_id=version) and until_at is null then raise exception 'ACCOUNT_ERASURE_RESTORE_FINANCIAL_RECONCILIATION_REQUIRED';end if;
 return until_at;
end $$;
do $$declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='account_erasure'::regnamespace and proname like 'restore_%' loop execute format('revoke all on function %s from public',f.signature);execute format('grant execute on function %s to ${role}',f.signature);end loop;end $$;
revoke all on function account_erasure.restore_finish_root(text,uuid,uuid,text) from ${role};
grant execute on function account_erasure.restore_gate(),account_erasure.restore_waiting(uuid),account_erasure.restore_finish_root(text,uuid,uuid,text) to ${coordinator};
grant execute on function account_erasure.restore_gate(),account_erasure.restore_execution_allowed(uuid,uuid) to ido_account_erasure_worker;
grant usage on schema account_erasure,public to ${role};grant select on account_erasure.restore_schema to ${role},${coordinator};
`;
const checksum=digest(sql);
async function authority(tx:QueryExecutor){return (await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.proname) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'restore_%'),
 'tables',(select jsonb_agg(jsonb_build_array(c.relname,c.relowner,c.relacl,(select jsonb_agg(jsonb_build_array(a.attnum,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid=c.oid)) order by c.relname) from pg_class c where c.relnamespace='account_erasure'::regnamespace and c.relname like 'restore_%'),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
 'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),has_any_column_privilege($1,c.oid,'INSERT,UPDATE,REFERENCES')) order by c.oid::regclass::text) from pg_class c join pg_namespace n on n.oid=c.relnamespace where c.relkind in('r','p') and (n.nspname in('public','ai_operations') or n.nspname='account_erasure' and (c.relname='jobs' or c.relname like 'restore_%'))),
 'parents',(select jsonb_agg(pg_get_userbyid(roleid) order by pg_get_userbyid(roleid)) from pg_auth_members where member=(select oid from pg_roles where rolname=$1))
 )::text,'UTF8')),'hex') sha`),[role])).rows[0]?.sha;}
async function verify(tx:QueryExecutor){const r=(await tx.query<{checksum:string;authority:string}>('select checksum,authority from account_erasure.restore_schema where version=1')).rows;if(r.length!==1||r[0]?.checksum!==checksum||r[0]?.authority!==await authority(tx))throw fail('SCHEMA_CHANGED');}
export async function installAccountErasureRestore(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=pg_catalog,public;set local statement_timeout='30s';set local lock_timeout='3s';select pg_advisory_xact_lock(hashtextextended('account-erasure-restore-v1',0))");
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.restore_schema') is not null present")).rows[0]?.present){await verify(tx);return;}
 if(!(await tx.query<{valid:boolean}>("select to_regclass('account_erasure.account_erasure_one_live_owner') is not null and not exists(select 1 from pg_constraint where conrelid='account_erasure.jobs'::regclass and conname='jobs_user_id_key') valid")).rows[0]?.valid)throw fail('LEDGER_REVISION_REQUIRED');
 const rows=(await tx.query<{safe:boolean}>('select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1',[role])).rows;if(rows.length&&rows[0]?.safe!==true)throw fail('ROLE_UNSAFE');if(!rows.length)await tx.query('create role '+role+' nologin noinherit');
 await tx.query(sql);await tx.query('insert into account_erasure.restore_schema values(1,$1,$2)',[checksum,await authority(tx)]);await verify(tx);
});}
export function createPostgresAccountErasureRestore(db:Database){
 async function run<T>(fn:(tx:QueryExecutor)=>Promise<T>,coordinatorRole=false){try{return await db.run(async tx=>{await tx.query(`set local role ${coordinatorRole?coordinator:role};set local search_path=pg_catalog,public;set local timezone='UTC';set local statement_timeout='15s';set local lock_timeout='2s'`);await verify(tx);return fn(tx);});}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);throw fail('STEP_UNCONFIRMED');}}
 const key=(w:Pick<RestoreOwner,'snapshotSha256'|'userId'>)=>{privateResultId(w.userId);if(!/^[a-f0-9]{64}$/u.test(w.snapshotSha256))throw fail('BINDING_INVALID');return [w.snapshotSha256,w.userId];};
 return {
  gate:()=>run(async tx=>{await tx.query('select account_erasure.restore_gate()');}),
  prepare(w:RestoreOwner){privateResultId(w.replayRequestId);key(w);return run(async tx=>{const present=(await tx.query<{present:boolean}>('select account_erasure.restore_prepare($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8) present',[...key(w).slice(0,2),w.replayRequestId,w.sourceManifestSha256,digest(w.identity),w.expectedObjects,w.identity.issuer,w.identity.subject])).rows[0]?.present;if(typeof present!=='boolean')throw fail('PROGRESS_INVALID');return {profilePresent:present};});},
  waiting(request:string){privateResultId(request);return run(async tx=>{const b=(await tx.query<{waiting:boolean}>('select account_erasure.restore_waiting($1::uuid) waiting',[request])).rows[0]?.waiting;if(typeof b!=='boolean')throw fail('PROGRESS_INVALID');return b;},true);},
  pending(w:RestoreOwner){return run(async tx=>{const rows=(await tx.query<{scan_cursor:number;next_check_at:Date;objects_complete:boolean;root_complete:boolean;profile_present:boolean;job_state:string|null;job_error:string|null}>('select * from account_erasure.restore_pending($1,$2::uuid)',key(w))).rows;if(rows.length!==1)throw fail('PROGRESS_INVALID');return rows[0]!;});},
  observe(w:RestoreOwner,ordinal:number,objectSha:string,retainUntil:string|null){return run(async tx=>{await tx.query('select account_erasure.restore_observe($1,$2::uuid,$3,$4,$5::timestamptz)',[...key(w),ordinal,objectSha,retainUntil]);});},
  finishObjects(w:RestoreOwner){return run(async tx=>(await tx.query<{complete:boolean}>('select account_erasure.restore_finish_objects($1,$2::uuid) complete',key(w))).rows[0]?.complete===true);},
  finishRoot(w:RestoreOwner,planSha:string|null){return run(async tx=>(await tx.query<{complete:boolean}>('select account_erasure.restore_finish_root($1,$2::uuid,$3::uuid,$4) complete',[...key(w),w.replayRequestId,planSha])).rows[0]?.complete===true,true);},
  retainedCopy(w:RestoreOwner,o:{resourceId:string;sourceSha256:string;objectKey:string;storageIdentity:string}){return run(async tx=>{await tx.query('select account_erasure.restore_gate()');const row=(await tx.query<{until_at:Date|null}>('select account_erasure.restore_retained_copy($1::uuid,$2::uuid,$3,$4,$5) until_at',[w.userId,o.resourceId,o.sourceSha256,o.objectKey,o.storageIdentity])).rows[0];return row?.until_at?.toISOString()??null;});},
 };
}
