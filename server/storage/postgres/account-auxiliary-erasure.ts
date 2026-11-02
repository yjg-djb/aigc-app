import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { verifyPurchaseAuthority } from "./account-purchase-erasure-schema.ts";
import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError,type AccountErasureClaim } from "../../context/account-erasure.ts";
import { auxiliaryErasureTables,auxiliaryErasureCatalog } from "./account-auxiliary-erasure-catalog.ts";
import { readErasureCatalog,erasureCatalogDigest } from "./account-erasure-catalog.ts";
import { verifyAccountPersonalDataErasure } from "./account-personal-data-erasure.ts";

const role="ido_account_auxiliary_erasure_worker",scope=[...auxiliaryErasureTables];
const verified=auxiliaryErasureCatalog.relations.map(x=>`${x.schema}.${x.name}`);
const guarded=scope.filter(x=>x!=="public.notifications");
const bridges=auxiliaryErasureCatalog.triggers.filter(x=>scope.includes(`public.${x.relation}` as typeof scope[number]));
const hash=(s:string)=>createHash("sha256").update(s).digest("hex");
const fail=(s:string)=>new AccountErasureError("ACCOUNT_ERASURE_AUXILIARY_"+s);
const validId=(s:string)=>`case when (${s}) ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then (${s})::uuid else null end`;
function owners(name:string,a:string):string[]{
 if(name==="public.notifications")return [`${a}.user_id`,validId(`${a}.data->>'actor_id'`)];
 if(name==="public.commerce_outbox")return [`${a}.user_id`,validId(`${a}.payload->'data'->>'actor_id'`)];
 if(name==="public.legacy_import_records")return [`account_erasure.auxiliary_legacy_owner(${a}.source_table,${a}.source_id,${a}.payload)`];
 return [`${a}.${["public.commerce_action_idempotency","public.observability_ingest_receipts"].includes(name)?"actor_id":"user_id"}`];
}
const owned=(name:string,a:string,o:string)=>owners(name,a).map(x=>`${x}=${o}`).join(" or ");
const sql=`
create table account_erasure.auxiliary_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
create table account_erasure.auxiliary_batches(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),captured_at timestamptz not null default clock_timestamp(),completed_at timestamptz);
create table account_erasure.auxiliary_legacy_sources(request_id uuid not null references account_erasure.auxiliary_batches(request_id),run_id uuid not null,source_table text not null,source_id text not null,source_sha256 text not null,primary key(request_id,run_id,source_table,source_id));
revoke all on account_erasure.auxiliary_schema,account_erasure.auxiliary_batches,account_erasure.auxiliary_legacy_sources from public;
create function account_erasure.auxiliary_context(owner uuid,phase text) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid and phase in('private_data','database')
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
 where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing' and j.next_step=phase and j.state='leased'
 and j.lease_until>clock_timestamp() and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid)
$$;
create function account_erasure.auxiliary_legacy_owner(p_source text,p_id text,p_payload jsonb) returns uuid language sql stable security definer set search_path=pg_catalog,public as $$
 select case when p_source in('auth.users','profiles') then ${validId("p_id")}
 when p_source in('payments','order_items','order_fulfillments') then (select user_id from public.orders where id=${validId("p_payload->>'order_id'")})
 when p_source='creation_assets' then (select user_id from public.creation_projects where id=${validId("p_payload->>'project_id'")})
 when p_source in('orders','generation_jobs','display_scenes','creation_projects','design_sessions','display_generation_sessions','addresses','cart_items','notifications','favorites','ai_generation_admissions','generation_cost_events','ai_content_safety_events') then ${validId("p_payload->>'user_id'")}
 else null end
$$;
create function account_erasure.auxiliary_guard_write() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare ids uuid[];target uuid;state text;owner uuid:=nullif(current_setting('app.account_id',true),'')::uuid;begin
 ${guarded.map((name,i)=>`${i?"elsif":"if"} TG_TABLE_SCHEMA='public' and TG_TABLE_NAME='${name.slice(7)}' then
 ids:=array[]::uuid[];if TG_OP<>'INSERT' then ids:=ids||array[${owners(name,"OLD").join(",")}];end if;
 if TG_OP<>'DELETE' then ids:=ids||array[${owners(name,"NEW").join(",")}];end if;`).join("\n")}
 else raise exception 'ACCOUNT_ERASURE_AUXILIARY_SCOPE_REQUIRED';end if;
 if current_setting('role',true)='${role}' then
  if TG_OP='DELETE' and account_erasure.auxiliary_context(owner,'database') then
   if owner=any(ids) then return OLD;end if;
   if TG_TABLE_NAME='legacy_import_records' then
    if exists(select 1 from account_erasure.auxiliary_legacy_sources s where s.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and s.run_id=OLD.run_id and s.source_table=OLD.source_table and s.source_id=OLD.source_id) then return OLD;end if;
   end if;
  end if;
  raise exception 'ACCOUNT_ERASURE_AUXILIARY_AUTHORITY_REQUIRED';
 end if;
 if TG_OP<>'DELETE' then
  if TG_TABLE_NAME='legacy_import_records' then
   if NEW.source_table in('creation_assets','payments','order_items','order_fulfillments') and ids=array[null::uuid] then raise exception 'ACCOUNT_ERASURE_AUXILIARY_LEGACY_OWNER_UNCONFIRMED';end if;
  end if;
  for target in select distinct id from unnest(ids) id where id is not null order by id loop
   select account_status into state from public.profiles where id=target for key share;
   if state is null or state not in('active','deletion_scheduled') then raise exception 'ACCOUNT_ERASURE_AUXILIARY_OWNER_FROZEN';end if;
  end loop;
 end if;
 if TG_OP='DELETE' then return OLD;end if;return NEW;
end $$;
${guarded.map(name=>`create trigger account_auxiliary_write_guard before insert or update or delete on ${name} for each row execute function account_erasure.auxiliary_guard_write();`).join("\n")}
create function account_erasure.auxiliary_preflight(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not(account_erasure.auxiliary_context(owner,'private_data') or account_erasure.auxiliary_context(owner,'database')) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_AUTHORITY_REQUIRED';end if;
 if exists(select 1 from public.commerce_outbox t where (${owned("public.commerce_outbox","t","owner")}) and t.status='processing') then raise exception 'ACCOUNT_ERASURE_AUXILIARY_WRITER_UNCONFIRMED';end if;
 if exists(select 1 from public.checkout_order_submission_intents where user_id=owner and status in('prepared','submitted')) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_CHECKOUT_UNSETTLED';end if;
 if exists(select 1 from public.legacy_import_records t where (${owned("public.legacy_import_records","t","owner")}) and t.payload::text ~* 'https?://') then raise exception 'ACCOUNT_ERASURE_AUXILIARY_HISTORICAL_FILE_RECONCILIATION_REQUIRED';end if;
 if exists(select 1 from public.legacy_import_records t where t.source_table in('creation_assets','payments','order_items','order_fulfillments') and account_erasure.auxiliary_legacy_owner(t.source_table,t.source_id,t.payload) is null) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_LEGACY_OWNER_UNCONFIRMED';end if;
 -- Financial source copies need a distinct retention decision. They cannot be erased under a content capability.
 if exists(select 1 from public.checkout_order_submission_intents i where i.user_id=owner and i.order_id is not null and not exists(select 1 from public.orders o where o.id=i.order_id and o.user_id=owner)) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_FOREIGN_ORDER_BINDING';end if;
 if exists(select 1 from public.orders where user_id=owner) or exists(select 1 from public.checkout_order_submission_intents where user_id=owner and order_id is not null) then
  if to_regclass('account_erasure.purchase_schema') is null then raise exception 'ACCOUNT_ERASURE_AUXILIARY_TRANSACTION_RETENTION_REQUIRED';end if;
  if account_erasure.auxiliary_context(owner,'private_data') then
   if not account_erasure.purchase_retention_reviewed(owner) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_TRANSACTION_RETENTION_REQUIRED';end if;
  elsif not account_erasure.purchase_retention_ready(owner) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_TRANSACTION_RETENTION_REQUIRED';end if;
 end if;
end $$;
create function account_erasure.auxiliary_capture(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;begin
 if not account_erasure.auxiliary_context(owner,'private_data') then raise exception 'ACCOUNT_ERASURE_AUXILIARY_AUTHORITY_REQUIRED';end if;
 perform account_erasure.auxiliary_preflight(owner);
 insert into account_erasure.auxiliary_batches(request_id,owner_id) values(request,owner) on conflict do nothing;
 insert into account_erasure.auxiliary_legacy_sources(request_id,run_id,source_table,source_id,source_sha256)
 select request,t.run_id,t.source_table,t.source_id,encode(sha256(convert_to(t.payload::text,'UTF8')),'hex') from public.legacy_import_records t
 where ${owned("public.legacy_import_records","t","owner")} on conflict do nothing;
end $$;
create function account_erasure.auxiliary_purge(owner uuid) returns bigint language plpgsql security definer set search_path=pg_catalog,public as $$
declare request uuid:=nullif(current_setting('app.erasure_request',true),'')::uuid;budget integer:=100;n integer;remaining bigint;begin
 if not account_erasure.auxiliary_context(owner,'database') or not exists(select 1 from account_erasure.auxiliary_batches where request_id=request and owner_id=owner) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_CAPTURE_REQUIRED';end if;
 perform account_erasure.auxiliary_preflight(owner);
 if exists(select 1 from public.legacy_import_records t join account_erasure.auxiliary_legacy_sources s on s.run_id=t.run_id and s.source_table=t.source_table and s.source_id=t.source_id
  where s.request_id=request and s.source_sha256<>encode(sha256(convert_to(t.payload::text,'UTF8')),'hex')) then raise exception 'ACCOUNT_ERASURE_AUXILIARY_SOURCE_CHANGED';end if;
 delete from public.legacy_import_records t where t.ctid in(select x.ctid from public.legacy_import_records x join account_erasure.auxiliary_legacy_sources s on s.run_id=x.run_id and s.source_table=x.source_table and s.source_id=x.source_id where s.request_id=request order by x.ctid limit budget);
 get diagnostics n=row_count;budget:=budget-n;
 ${["public.checkout_order_submission_intent_events","public.checkout_order_submission_intents","public.commerce_action_idempotency","public.observability_ingest_receipts","public.commerce_outbox","public.notifications"].map(name=>`delete from ${name} where ctid in(select t.ctid from ${name} t where (${owned(name,"t","owner")}) ${name.endsWith("_intents")?"and not exists(select 1 from public.checkout_order_submission_intent_events e where e.user_id=t.user_id and e.idempotency_key=t.idempotency_key)":""} order by t.ctid limit budget);get diagnostics n=row_count;budget:=budget-n;`).join("\n")}
 select ${scope.filter(n=>n!=="public.legacy_import_records").map(n=>`(select count(*) from ${n} t where ${owned(n,"t","owner")})`).join("+")}+
 (select count(*) from public.legacy_import_records t join account_erasure.auxiliary_legacy_sources s on s.run_id=t.run_id and s.source_table=t.source_table and s.source_id=t.source_id where s.request_id=request) into remaining;
 if remaining=0 then update account_erasure.auxiliary_batches set completed_at=coalesce(completed_at,clock_timestamp()) where request_id=request;end if;
 return remaining;
end $$;
grant select on account_erasure.auxiliary_schema to ${role};
grant usage on schema account_erasure,public to ${role};grant select on public.profiles to ${role};grant update(updated_at) on public.profiles to ${role};
do $$declare f record;begin for f in select p.oid::regprocedure signature from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'auxiliary_%' loop
 execute format('revoke all on function %s from public',f.signature);execute format('grant execute on function %s to ${role}',f.signature);end loop;end $$;
`;
const checksum=hash(sql+JSON.stringify(bridges));
async function source(tx:QueryExecutor,installed:boolean){
 await verifyAccountPersonalDataErasure(tx);
 if(await readErasureCatalog(tx,{relations:verified,referenceTargets:scope,
 omittedTriggers:[{relation:"public.notifications",name:"account_personal_write_guard"},...(installed?guarded.map(relation=>({relation,name:"account_auxiliary_write_guard"})):[])],
 omittedPolicies:["account_personal_access","account_personal_bound"].map(name=>({relation:"public.notifications",name})),
 restoredTriggerFunctions:installed?bridges.map(b=>({relation:`public.${b.relation}`,name:b.name,sha256:b.function_sha256,function:b.function,trigger_sha256:b.trigger_sha256})):[]})!==erasureCatalogDigest(auxiliaryErasureCatalog))throw fail("CATALOG_CHANGED");
}
async function authority(tx:QueryExecutor){
 await tx.query("set local search_path=pg_catalog");const r=(await tx.query<{sha:string}>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
 'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.proname) from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'auxiliary_%'),
 'triggers',(select jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgrelid::regclass::text,t.tgname) from pg_trigger t join pg_proc p on p.oid=t.tgfoid where p.pronamespace='account_erasure'::regnamespace and p.proname like 'auxiliary_%'),
 'storage',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl) order by c.relname) from pg_class c where c.relnamespace='account_erasure'::regnamespace and c.relname like 'auxiliary_%'),
 'shape',(select jsonb_agg(jsonb_build_array(c.relname,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull) order by c.relname,a.attnum) from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped where c.relnamespace='account_erasure'::regnamespace and c.relname like 'auxiliary_%'),
 'constraints',(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by c.relname,k.conname) from pg_constraint k join pg_class c on c.oid=k.conrelid where c.relnamespace='account_erasure'::regnamespace and c.relname like 'auxiliary_%'),
 'sources',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relacl,has_table_privilege($1,c.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) order by c.oid::regclass::text) from pg_class c where c.oid::regclass::text=any($2::text[])),
 'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolinherit,rolbypassrls,rolcreaterole,rolcreatedb,rolreplication) from pg_roles where rolname=$1),
 'parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1)))::text,'UTF8')),'hex') sha`),[role,scope])).rows[0];await tx.query("set local search_path=public,pg_catalog");if(!r?.sha)throw fail("SCHEMA_REQUIRED");return r.sha;
}
async function verify(tx:QueryExecutor){const r=(await tx.query<{checksum:string;authority:string}>("select checksum,authority from account_erasure.auxiliary_schema where version=1")).rows;if(r.length!==1||r[0]?.checksum!==checksum||r[0]?.authority!==await authority(tx))throw fail("SCHEMA_CHANGED");await source(tx,true);}
export async function installAccountAuxiliaryErasure(db:Database){await db.run(async tx=>{
 await tx.query("set local lock_timeout='3s';set local statement_timeout='30s';set local search_path=public,pg_catalog");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-auxiliary-erasure-v1',0))");await tx.query(`lock table ${[...verified].sort().join(",")} in share row exclusive mode`);
 if((await tx.query<{yes:boolean}>("select to_regclass('account_erasure.auxiliary_schema') is not null yes")).rows[0]?.yes){await verify(tx);if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.purchase_schema') is not null present")).rows[0]?.present)await verifyPurchaseAuthority(tx);return;}
 await source(tx,false);const r=(await tx.query<{safe:boolean}>("select not(rolcanlogin or rolsuper or rolinherit or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication) and not exists(select 1 from pg_auth_members where member=p.oid) safe from pg_roles p where rolname=$1",[role])).rows;if(r.length&&r[0]?.safe!==true)throw fail("ROLE_UNSAFE");if(!r.length)await tx.query(`create role ${role} nologin noinherit`);
 if((await tx.query<{unsafe:boolean}>("select exists(select 1 from unnest($2::text[]) name where has_table_privilege($1,name,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')) unsafe",[role,scope])).rows[0]?.unsafe!==false)throw fail("ROLE_UNSAFE");
 await tx.query(sql);
 for(const [i,b] of bridges.entries()){
  const original=(await tx.query<{body:string}>(`select prosrc body from pg_proc where oid=to_regprocedure($1)`,[`public.${b.function}()`])).rows[0];if(!original)throw fail("RECEIPT_GUARD_REQUIRED");
  await tx.query(`create function account_erasure.auxiliary_receipt_guard_${i}() returns trigger language plpgsql as $bridge$begin
   if TG_OP='DELETE' and current_setting('role',true)='${role}' and account_erasure.auxiliary_context(${b.relation==="checkout_order_submission_intent_events"?"OLD.user_id":"OLD.actor_id"},'database') then return OLD;end if;
   ${original.body.trim().endsWith(";")?original.body:original.body+";"} end $bridge$;
   revoke all on function account_erasure.auxiliary_receipt_guard_${i}() from public;
   drop trigger ${b.name} on public.${b.relation};
   create trigger ${b.name} before update or delete on public.${b.relation} for each row execute function account_erasure.auxiliary_receipt_guard_${i}();`);
 }
 await tx.query("insert into account_erasure.auxiliary_schema values(1,$1,$2)",[checksum,await authority(tx)]);await verify(tx);if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.purchase_schema') is not null present")).rows[0]?.present)await verifyPurchaseAuthority(tx);
});}
export function createPostgresAccountAuxiliaryEraser(db:Database){
 async function run(c:AccountErasureClaim,phase:"private_data"|"database",signal:AbortSignal){
  if(c.nextStep!==phase)throw fail("PHASE_INVALID");
  try{return await db.run(async tx=>{signal.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
   const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update",[c.userId])).rows[0];await verify(tx);if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.purchase_schema') is not null present")).rows[0]?.present)await verifyPurchaseAuthority(tx);
   if(!p||p.identity_issuer!==c.identity.issuer||p.identity_subject!==c.identity.subject)throw fail("AUTHORITY_REQUIRED");
   const r=await tx.query<{remaining:string}>(phase==="private_data"?"select account_erasure.auxiliary_capture($1::uuid)":"select account_erasure.auxiliary_purge($1::uuid) remaining",[c.userId]);signal.throwIfAborted();
   if(phase==="private_data")return {scope:"notifications-and-historical-copies" as const,complete:false,remainingRows:null};const n=Number(r.rows[0]?.remaining);if(!Number.isSafeInteger(n)||n<0)throw fail("COUNT_INVALID");return {scope:"notifications-and-historical-copies" as const,complete:n===0,remainingRows:n};
  });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_AUXILIARY_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);if(signal.aborted)throw fail("ABORTED");throw fail("STEP_UNCONFIRMED");}
 }
 return {capture:(c:AccountErasureClaim,s:AbortSignal)=>run(c,"private_data",s),runBatch:(c:AccountErasureClaim,s:AbortSignal)=>run(c,"database",s)};
}
