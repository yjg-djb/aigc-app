import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { materialProvenanceSql } from "./creative-material-provenance.ts";
import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, type AccountErasureClaim } from "../../context/account-erasure.ts";
import { contentErasureCatalog, contentErasureTables } from "./account-content-erasure-catalog.ts";
import { erasureCatalogDigest, readErasureCatalog } from "./account-erasure-catalog.ts";

const role="ido_account_content_erasure_worker",tables=[...contentErasureTables];
const verified=contentErasureCatalog.relations.map(t=>`${t.schema}.${t.name}`);
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_CONTENT_"+s);
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const q=(s:string)=>{if(!/^[a-z_][a-z0-9_]{0,62}$/u.test(s))throw fail("IDENTIFIER_INVALID");return '"'+s+'"';};
const table=(s:string)=>s.split(".").map(q).join(".");
function owners(name:string,a:string):readonly string[]{
 const field=(s:string)=>`${a}.${q(s)}`;
 if(name==="public.content_follows")return [field("follower_id"),field("creator_id")];
 if(name==="content_mutation_receipts.receipts")return [field("owner_id")];
 if(name==="public.prompt_versions")return [`(select account_erasure.content_project_owner(d.project_id) from public.prompt_definitions d where d.id=${field("prompt_id")})`];
 if(["public.creation_assets","public.knowledge_items","public.prompt_definitions"].includes(name))return [`account_erasure.content_project_owner(${field("project_id")})`];
 if(name==="public.content_publication_appeals")return [field("submitted_by")];
 if(name==="public.content_publication_events")return [field("actor_id")];
 if(name==="public.content_interaction_events")return [field("user_id"),field("target_user_id")];
 return [field("user_id")];
}
const predicate=(name:string,alias:string,owner:string)=>owners(name,alias).map(x=>`${x}=${owner}`).join(" or ");
const pointerSql=`select jsonb_build_object(
 'assets',(select coalesce(jsonb_agg(jsonb_build_array(a.id,a.url,a.metadata) order by a.id),'[]'::jsonb) from public.creation_assets a join public.creation_projects p on p.id=a.project_id where p.user_id=owner),
 'legacy_generation',(select coalesce(jsonb_agg(jsonb_build_array(id,image_url) order by id),'[]'::jsonb) from public.generation_jobs where user_id=owner),
 'legacy_display',(select coalesce(jsonb_agg(jsonb_build_array(id,image_url) order by id),'[]'::jsonb) from public.display_scenes where user_id=owner),
 'avatar',(select avatar_url from public.profiles where id=owner))`;
const sql=`
create table account_erasure.content_batches(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),
 pointers_sha256 text not null check(pointers_sha256 ~ '^[a-f0-9]{64}$'),captured_at timestamptz not null default clock_timestamp(),prepared_at timestamptz,completed_at timestamptz);
revoke all on account_erasure.content_batches from public;
create function account_erasure.content_context(owner uuid,phase text) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid and phase in('private_data','database')
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
 where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing' and j.next_step=phase and j.state='leased'
 and j.lease_until>clock_timestamp() and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid)
$$;
create function account_erasure.content_project_owner(project uuid) returns uuid language sql stable security definer set search_path=pg_catalog,public as $$
 select case when count(distinct id)=1 then (array_agg(distinct id))[1] else null end from(
  select user_id id from public.creation_projects where id=project union select user_id from public.agent_runtime_tasks where project_id=project
  union select user_id from public.ai_generation_jobs where project_id=project union select user_id from public.ai_designer_sessions where id=project
  union select user_id from public.generation_jobs where project_id=project union select user_id from public.display_scenes where project_id=project
 ) owners
$$;
create function account_erasure.content_pointer_hash(owner uuid) returns text language sql stable security definer set search_path=pg_catalog,public as $$
 select encode(sha256(convert_to((${pointerSql})::text,'UTF8')),'hex')
$$;
create function account_erasure.content_remaining(owner uuid) returns bigint language sql stable security definer set search_path=pg_catalog,public as $$select
 ${tables.filter(t=>t!=="content_mutation_receipts.receipts").map(t=>`(select count(*) from ${table(t)} t where ${predicate(t,"t","owner")})`).join("+")}
$$;
create function account_erasure.content_guard_write() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare ids uuid[];target uuid;state text;owner uuid:=nullif(current_setting('app.account_id',true),'')::uuid;begin
 ${tables.filter(t=>t!=="content_mutation_receipts.receipts").map((t,i)=>`${i?"elsif":"if"} TG_TABLE_SCHEMA='${t.split(".")[0]}' and TG_TABLE_NAME='${t.split(".")[1]}' then
 ids:=array[]::uuid[];if TG_OP<>'INSERT' then ids:=ids||array[${owners(t,"OLD").join(",")}];end if;
 if TG_OP<>'DELETE' then ids:=ids||array[${owners(t,"NEW").join(",")}];end if;`).join("\n")}
 else raise exception 'ACCOUNT_ERASURE_CONTENT_SCOPE_REQUIRED';end if;
 if current_setting('role',true)='${role}' then
  if not account_erasure.content_context(owner,'database') or not exists(select 1 from account_erasure.content_batches where request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and owner_id=owner and prepared_at is not null and completed_at is null)
  then raise exception 'ACCOUNT_ERASURE_CONTENT_AUTHORITY_REQUIRED';end if;
  if TG_OP='DELETE' and (owner=any(ids) or pg_trigger_depth()>1) then return OLD;end if;
  -- Only FK SET NULL actions may update another retained row during the fixed parent purge.
  if pg_trigger_depth()>1 and TG_OP='UPDATE' and (to_jsonb(NEW)-array['parent_id','project_id'])=(to_jsonb(OLD)-array['parent_id','project_id']) then return NEW;end if;
  raise exception 'ACCOUNT_ERASURE_CONTENT_SCOPE_REQUIRED';
 end if;

 for target in select distinct id from unnest(ids) id where id is not null order by id loop
  select account_status into state from public.profiles where id=target for key share;
  if state is null or state not in('active','deletion_scheduled') then raise exception 'ACCOUNT_ERASURE_CONTENT_OWNER_FROZEN';end if;
 end loop;
 if TG_OP='DELETE' then return OLD;end if;return NEW;
end $$;
${tables.filter(t=>t!=="content_mutation_receipts.receipts").map(t=>`create trigger account_content_write_guard before insert or update or delete on ${table(t)} for each row execute function account_erasure.content_guard_write();`).join("\n")}
create function account_erasure.content_capture(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare item record;begin
 if not account_erasure.content_context(owner,'private_data') then raise exception 'ACCOUNT_ERASURE_CONTENT_AUTHORITY_REQUIRED';end if;
 -- A frozen, already captured pointer set remains valid after the native eraser physically removes
 -- its original material. Re-entry must compare the sealed set, not require the erased source back.
 if exists(select 1 from account_erasure.content_batches where request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and owner_id=owner) then
  if not exists(select 1 from account_erasure.content_batches where request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and owner_id=owner and pointers_sha256=account_erasure.content_pointer_hash(owner)) then raise exception 'ACCOUNT_ERASURE_CONTENT_SOURCE_CHANGED';end if;
  return;
 end if;
 -- Resolve every platform-hosted file while its original provenance is still available.
 for item in select a.url value from public.creation_assets a join public.creation_projects p on p.id=a.project_id where p.user_id=owner
  union all select image_url from public.generation_jobs where user_id=owner union all select image_url from public.display_scenes where user_id=owner
  union all select avatar_url from public.profiles where id=owner loop
  if item.value is not null and item.value<>'' and not exists(select 1 from public.creative_materials m where m.owner_id=owner and m.public_url=item.value)
   and not exists(select 1 from public.ai_private_results r where r.user_id=owner and item.value='/api/ai/private-results/'||r.generation_id::text||'/content')
  then raise exception 'ACCOUNT_ERASURE_CONTENT_ORIGINAL_FILE_MAPPING_REQUIRED';end if;
 end loop;
 if exists(select 1 from (select project_id from public.knowledge_items where project_id is not null union select project_id from public.prompt_definitions where project_id is not null) p
  where account_erasure.content_project_owner(p.project_id) is null) then raise exception 'ACCOUNT_ERASURE_CONTENT_PROJECT_OWNER_UNCONFIRMED';end if;
 if exists(select 1 from public.generation_jobs where user_id=owner and status not in('completed','failed','cancelled'))
  or exists(select 1 from public.display_scenes where user_id=owner and status in('queued','running','processing')) then raise exception 'ACCOUNT_ERASURE_CONTENT_WRITERS_UNCONFIRMED';end if;
 if exists(select 1 from public.content_reports where reporter_id=owner or resource_id in(select id from public.creation_projects where user_id=owner) or resource_id in(select id from public.content_comments where user_id=owner)) or exists(select 1 from public.content_moderation_appeals where submitted_by=owner)
  or exists(select 1 from public.content_moderation_events where actor_id=owner) then raise exception 'ACCOUNT_ERASURE_CONTENT_SAFETY_RECORD_REVIEW_REQUIRED';end if;
 insert into account_erasure.content_batches(request_id,owner_id,pointers_sha256) values(nullif(current_setting('app.erasure_request',true),'')::uuid,owner,account_erasure.content_pointer_hash(owner)) on conflict do nothing;
 if not exists(select 1 from account_erasure.content_batches where request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and owner_id=owner and pointers_sha256=account_erasure.content_pointer_hash(owner))
 then raise exception 'ACCOUNT_ERASURE_CONTENT_SOURCE_CHANGED';end if;
end $$;
create function account_erasure.content_purge(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$
declare remaining bigint;request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;batch account_erasure.content_batches%rowtype;begin
 if not account_erasure.content_context(owner,'database') then raise exception 'ACCOUNT_ERASURE_CONTENT_AUTHORITY_REQUIRED';end if;
 select * into batch from account_erasure.content_batches where request_id=request and owner_id=owner for update;
 if not found then raise exception 'ACCOUNT_ERASURE_CONTENT_CAPTURE_REQUIRED';end if;
 if exists(select 1 from (select project_id from public.knowledge_items where project_id is not null union select project_id from public.prompt_definitions where project_id is not null) p
  where account_erasure.content_project_owner(p.project_id) is null) then raise exception 'ACCOUNT_ERASURE_CONTENT_PROJECT_OWNER_UNCONFIRMED';end if;
 if batch.completed_at is not null then if account_erasure.content_remaining(owner)<>0 then raise exception 'ACCOUNT_ERASURE_CONTENT_SOURCE_REAPPEARED';end if;return 0;end if;
 if batch.prepared_at is null then
  if batch.pointers_sha256<>account_erasure.content_pointer_hash(owner) then raise exception 'ACCOUNT_ERASURE_CONTENT_SOURCE_CHANGED';end if;
  if not exists(select 1 from account_erasure.artifact_batches where request_id=request and owner_id=owner and completed_at is not null)
   or exists(select 1 from public.creative_materials where owner_id=owner) or exists(select 1 from public.ai_private_results where user_id=owner and state<>'revoked') then raise exception 'ACCOUNT_ERASURE_CONTENT_FILE_PROOFS_REQUIRED';end if;
  update account_erasure.content_batches set prepared_at=clock_timestamp() where request_id=request;
 end if;
 -- Delete the parent through its existing, explicitly supported cascade. Immutable publication receipts
 -- remain protected for ordinary users; the original guard permits only an actually absent parent.
 delete from public.knowledge_items where ctid in(select t.ctid from public.knowledge_items t where ${predicate("public.knowledge_items","t","owner")} order by t.ctid limit 100);
 delete from public.prompt_definitions where ctid in(select t.ctid from public.prompt_definitions t where ${predicate("public.prompt_definitions","t","owner")} order by t.ctid limit 100);
 delete from public.creation_projects where id in(select p.id from public.creation_projects p where p.user_id=owner
  and not exists(select 1 from public.knowledge_items where project_id=p.id) and not exists(select 1 from public.prompt_definitions where project_id=p.id) order by p.id limit 1);
 ${["public.generation_jobs","public.display_scenes","public.content_comments","public.content_follows","public.content_interaction_events","public.content_publication_appeals","public.content_reactions","public.content_share_events"].map(t=>`delete from ${table(t)} where ctid in(select t.ctid from ${table(t)} t where ${predicate(t,"t","owner")} order by t.ctid limit 100);`).join("\n")}

 remaining:=account_erasure.content_remaining(owner);
 if remaining=0 then update account_erasure.content_batches set completed_at=clock_timestamp() where request_id=request;end if;return remaining;
end $$;
create table account_erasure.content_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on account_erasure.content_schema from public;
grant usage on schema public,account_erasure to ${role};grant select(id,identity_issuer,identity_subject),update(updated_at) on public.profiles to ${role};
grant select on account_erasure.content_schema to ${role};
do $$declare f record;begin for f in select oid::regprocedure signature from pg_proc where pronamespace='account_erasure'::regnamespace and proname like 'content_%' loop
 execute format('revoke all on function %s from public',f.signature);execute format('grant execute on function %s to ${role}',f.signature);end loop;end $$;
`;
const checksum=hash(sql);
async function authority(tx:QueryExecutor){
 await tx.query("set local search_path=pg_catalog");
 const row=(await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.proname) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'content_%'),
 'triggers',(select jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgrelid::regclass::text,t.tgname) from pg_trigger t where t.tgname='account_content_write_guard'),
 'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl) order by c.oid::regclass::text) from pg_class c where c.relnamespace='account_erasure'::regnamespace and c.relname in('content_schema','content_batches')),
 'source_access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relacl,has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) order by c.oid::regclass::text) from pg_class c where c.oid::regclass::text=any($2::text[])),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication) from pg_roles where rolname=$1),
 'parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
 )::text,'UTF8')),'hex') sha`),[role,tables])).rows[0];await tx.query("set local search_path=public,pg_catalog");if(!row?.sha)throw fail("SCHEMA_REQUIRED");return row.sha;
}
async function source(tx:QueryExecutor,installed:boolean){
 const body=materialProvenanceSql.match(/create function material_storage\.guard_source\(\) returns trigger language plpgsql as \$\$([\s\S]*?)\$\$;/u)?.[1];
 const guard=(await tx.query<{body:string;safe:boolean}>(`select p.prosrc body,not p.prosecdef and p.proconfig is null and l.lanname='plpgsql' and t.tgenabled='O' and t.tgtype=27 and t.tgattr::text='' and t.tgqual is null safe from pg_proc p join pg_language l on l.oid=p.prolang join pg_trigger t on t.tgfoid=p.oid where p.oid=to_regprocedure('material_storage.guard_source()') and t.tgrelid='public.creative_materials'::regclass and t.tgname='material_storage_source_guard'`)).rows;
 if(!body||guard.length!==1||guard[0]?.body!==body||guard[0]?.safe!==true)throw fail("PROVENANCE_GUARD_CHANGED");
 if(await readErasureCatalog(tx,{relations:verified,referenceTargets:tables,
 omittedTriggers:[{relation:"public.creative_materials",name:"material_storage_source_guard"},...(installed?tables.filter(t=>t!=="content_mutation_receipts.receipts").map(relation=>({relation,name:"account_content_write_guard"})):[])],
 omittedPolicies:[{relation:"public.creation_assets",name:"erasure_material_asset_read"},{relation:"public.creation_projects",name:"erasure_material_creation_read"}]})!==erasureCatalogDigest(contentErasureCatalog))throw fail("CATALOG_CHANGED");
}
async function verify(tx:QueryExecutor){const r=(await tx.query<{checksum:string;authority:string}>("select checksum,authority from account_erasure.content_schema where version=1")).rows;if(r.length!==1||r[0]?.checksum!==checksum||r[0]?.authority!==await authority(tx))throw fail("SCHEMA_CHANGED");await source(tx,true);}
export async function installAccountContentErasure(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='30s'");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-content-erasure-v1',0))");
 await tx.query(`lock table ${[...verified].sort().map(table).join(",")} in share row exclusive mode`);
 if((await tx.query<{yes:boolean}>("select to_regclass('account_erasure.content_schema') is not null yes")).rows[0]?.yes){await verify(tx);return;}
 await source(tx,false);const r=(await tx.query<{safe:boolean}>("select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication) and not exists(select 1 from pg_auth_members where member=p.oid) safe from pg_roles p where rolname=$1",[role])).rows;if(r.length&&r[0]?.safe!==true)throw fail("ROLE_UNSAFE");if(!r.length)await tx.query(`create role ${role} nologin noinherit`);
 if((await tx.query<{unsafe:boolean}>("select exists(select 1 from unnest($2::text[]) name where has_table_privilege($1,name,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) unsafe",[role,tables])).rows[0]?.unsafe!==false)throw fail("ROLE_UNSAFE");
 await tx.query(sql);await tx.query("insert into account_erasure.content_schema values(1,$1,$2)",[checksum,await authority(tx)]);await verify(tx);
});}
export function createPostgresAccountContentEraser(db:Database){
 async function run(c:AccountErasureClaim,phase:"private_data"|"database",signal:AbortSignal){
  if(c.nextStep!==phase)throw fail("PHASE_INVALID");
  try{return await db.run(async tx=>{
   signal.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);
   await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
   const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update",[c.userId])).rows[0];await verify(tx);
   if(!p||p.identity_issuer!==c.identity.issuer||p.identity_subject!==c.identity.subject||!(await tx.query<{yes:boolean}>("select account_erasure.content_context($1::uuid,$2) yes",[c.userId,phase])).rows[0]?.yes)throw fail("AUTHORITY_REQUIRED");
   const result=await tx.query<{remaining:string}>(phase==="private_data"?"select account_erasure.content_capture($1::uuid)":"select account_erasure.content_purge($1::uuid) remaining",[c.userId]);signal.throwIfAborted();
   if(phase==="private_data")return {scope:"public-and-legacy-content" as const,complete:false,remainingRows:null};
   const n=Number(result.rows[0]?.remaining);if(!Number.isSafeInteger(n)||n<0)throw fail("COUNT_INVALID");return {scope:"public-and-legacy-content" as const,complete:n===0,remainingRows:n};
  });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_CONTENT_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);if(signal.aborted)throw fail("ABORTED");throw fail("STEP_UNCONFIRMED");}
 }
 return {capture:(c:AccountErasureClaim,s:AbortSignal)=>run(c,"private_data",s),runBatch:(c:AccountErasureClaim,s:AbortSignal)=>run(c,"database",s)};
}
