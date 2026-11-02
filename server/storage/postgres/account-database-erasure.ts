import { verifyPurchaseAuthority } from "./account-purchase-erasure-schema.ts";
import { databaseAuthoritySql } from "./account-database-erasure-authority.ts";
import { createHash } from "node:crypto";
import type { Database,QueryExecutor } from "../../core/database.ts";
import { AccountErasureError,type AccountErasureClaim } from "../../context/account-erasure.ts";
import { databaseOwnerSpec,databaseDeletionOrder,databaseForeignKeys,databaseSourceCatalog,databasePurgeSpecSha256,databaseErasureRole } from "./account-database-erasure-spec.ts";
import { databaseOwnerExpression,databaseGuardPredecessorAllowed,databaseDeleteContextSql,installDatabaseDeleteBridges,databaseBridgeMetadataSql,readVerifiedDatabaseDeleteBridges } from "./account-erasure-trigger-bridge.ts";
import { readErasureCatalog,erasureCatalogDigest } from "./account-erasure-catalog.ts";

const role=databaseErasureRole,scope=databaseOwnerSpec.map(s=>s.relation),verified=databaseSourceCatalog.relations.map(s=>`${s.schema}.${s.name}`);
const fail=(code:string)=>new AccountErasureError("ACCOUNT_ERASURE_DATABASE_"+code);
const quote=(s:string)=>{if(!/^[a-z_][a-z0-9_]{0,62}$/u.test(s))throw fail("IDENTIFIER_INVALID");return '"'+s+'"';};
const table=(s:string)=>s.split(".").map(quote).join(".");
const integer=(v:unknown)=>{const n=Number(v);if(!Number.isSafeInteger(n)||n<0)throw fail("COUNT_INVALID");return n;};
const specFor=(name:string)=>{const value=databaseOwnerSpec.find(s=>s.relation===name);if(!value)throw fail("SCOPE_REQUIRED");return value;};
const owns=(name:string,alias:string,owner:string)=>`${databaseOwnerExpression(specFor(name),alias,owner)}=${owner}`;
const join=(f:typeof databaseForeignKeys[number],child:string,parent:string)=>f.pairs.map(p=>`${child}.${quote(p.child)}=${parent}.${quote(p.parent)}`).join(" and ");
const incoming=(name:string)=>databaseForeignKeys.filter(f=>f.parent===name);
const parentKeys=(name:string)=>[...new Set(incoming(name).flatMap(f=>f.pairs.map(p=>p.parent)))].sort();
const dependencyFunction=(name:string)=>"database_unreferenced_"+createHash("sha256").update(name).digest("hex").slice(0,20);
const predecessorRestorations=databaseSourceCatalog.triggers.filter(t=>t.function==="prevent_ai_evidence_delete").map(t=>({relation:`${t.schema}.${t.relation}`,name:t.name,sha256:t.function_sha256}));
async function verifySource(tx:QueryExecutor,installed:boolean){
 const shared=(await tx.query<{sha:string}>("select encode(sha256(convert_to(pg_get_functiondef('public.prevent_ai_evidence_delete()'::regprocedure),'UTF8')),'hex') sha")).rows[0]?.sha;
 if(!shared||predecessorRestorations.some(p=>!databaseGuardPredecessorAllowed("prevent_ai_evidence_delete",shared,p.sha256)))throw fail("CATALOG_CHANGED");
 if(await readErasureCatalog(tx,{relations:verified,referenceTargets:scope,
   omittedTriggers:installed?scope.map(relation=>({relation,name:"account_database_write_guard"})):[],
   omittedPolicies:installed?scope.flatMap(relation=>["account_database_access","account_database_bound"].map(name=>({relation,name}))):[],
   restoredTriggerFunctions:predecessorRestorations})!==erasureCatalogDigest(databaseSourceCatalog))throw fail("CATALOG_CHANGED");
}
const ownerRecords=(spec:typeof databaseOwnerSpec[number],record:string)=>spec.owner.kind==="anyColumn"
 ?spec.owner.columns.map(c=>`${record}.${quote(c)}`)
 :[databaseOwnerExpression(spec,record.toLowerCase(),"nullif(current_setting('app.account_id',true),'')::uuid").replaceAll(`"${record.toLowerCase()}".`,`${record}.`)];
const batchSql=`
create table account_erasure.database_batches(request_id uuid primary key references account_erasure.jobs(request_id),owner_id uuid not null references public.profiles(id),
 spec_sha256 text not null check(spec_sha256='${databasePurgeSpecSha256}'),initial_rows bigint not null check(initial_rows>=0),removed_rows bigint not null default 0 check(removed_rows>=0),prepared_at timestamptz,completed_at timestamptz);
create function account_erasure.database_base_context(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
  where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing' and j.next_step='database' and j.state='leased'
  and j.lease_until>clock_timestamp() and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid)
$$;
${databaseDeleteContextSql}
create function account_erasure.database_remaining(owner uuid) returns bigint language sql stable as $$select
 ${scope.map(name=>`(select count(*) from ${table(name)} t where ${owns(name,"t","owner")})`).join("+")}
$$;
-- Business/writer eligibility is checked before the first external delete in any phase.
create function account_erasure.database_review_context(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
 where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing' and j.next_step in('private_data','identity','database') and j.state='leased'
 and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.lease_until>clock_timestamp())
$$;
create function account_erasure.database_eligibility(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.database_review_context(owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED';end if;

 if exists(select 1 from public.ai_agent_system_models where source_user_id=owner)
  or exists(select 1 from public.ai_agent_company_assets where user_id=owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_LICENSED_SOURCE_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.agent_model_invocations where user_id=owner and completed_at is null)
  or exists(select 1 from public.ai_generation_jobs where user_id=owner and status not in ('completed','failed','cancelled'))
  or exists(select 1 from public.agent_runtime_tasks where user_id=owner and status not in ('completed','failed'))
  or exists(select 1 from public.ai_designer_turns where user_id=owner and state not in ('completed','failed'))
  or exists(select 1 from public.ai_guide_commands where user_id=owner and status not in ('completed','failed'))
  or exists(select 1 from designer_generation.intents where user_id=owner and state='pending')
  or exists(select 1 from public.ai_agent_submissions s join public.ai_generation_jobs j on j.id=s.generation_id
    where s.user_id=owner and not(s.state='bound' or s.state='prepared' and s.dispatch_attempt=0 and not j.provider_invoked))
  or exists(select 1 from public.ai_display_agent_submissions s join public.ai_generation_jobs j on j.id=s.generation_id
    where s.user_id=owner and not(s.state='bound' or s.state='prepared' and s.dispatch_attempt=0 and not j.provider_invoked))
  or exists(select 1 from public.ai_private_recovery_jobs where user_id=owner and state<>'completed')
 then raise exception 'ACCOUNT_ERASURE_DATABASE_WRITERS_UNCONFIRMED';end if;
 if exists(select 1 from public.ai_credit_reservations where user_id=owner and status='reserved')
  or exists(select 1 from public.ai_credit_accounts where user_id=owner and (reserved_credits<>0 or plan_key<>'starter'))
 then raise exception 'ACCOUNT_ERASURE_DATABASE_ENTITLEMENT_REVIEW_REQUIRED';end if;
 if exists(select 1 from public.ai_manual_tasks where user_id=owner and status not in ('resolved','dismissed'))
  or exists(select 1 from public.ai_agent_app_adjudications where user_id=owner)
 then raise exception 'ACCOUNT_ERASURE_DATABASE_INCIDENT_RETENTION_REQUIRED';end if;
 if exists(select 1 from public.designer_purchase_versions v where user_id=owner and
  (exists(select 1 from public.designer_order_deliveries d where d.design_version_id=v.id)
   or exists(select 1 from public.order_items i where jsonb_path_exists(i.customization,('$.** ? (@ like_regex "^'||v.id::text||'$" flag "i")')::jsonpath))
   or exists(select 1 from public.orders o where jsonb_path_exists(o.metadata,('$.** ? (@ like_regex "^'||v.id::text||'$" flag "i")')::jsonpath))))
 then
 if to_regclass('account_erasure.purchase_schema') is null then raise exception 'ACCOUNT_ERASURE_DATABASE_TRADE_RETENTION_REQUIRED';end if;
 if not account_erasure.purchase_retention_reviewed(owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_TRADE_RETENTION_REQUIRED';end if;
 end if;
end $$;
create function account_erasure.database_preflight(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.database_base_context(owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED';end if;
 perform account_erasure.database_eligibility(owner);
 if exists(select 1 from public.designer_purchase_versions where user_id=owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_PURCHASE_SOURCES_REMAIN';end if;
 ${databaseForeignKeys.filter(f=>!f.internal).map(f=>`if exists(select 1 from ${table(f.child)} c join ${table(f.parent)} t on ${join(f,"c","t")} where ${owns(f.parent,"t","owner")}) then raise exception 'ACCOUNT_ERASURE_DATABASE_RELATED_DOMAIN_REQUIRED';end if;`).join("\n")}
 ${databaseForeignKeys.filter(f=>f.internal).map(f=>{const child=specFor(f.child);const canonical=child.owner.kind==="anyColumn"?`c.${quote(child.owner.columns[1])}`:databaseOwnerExpression(child,"c","owner");return `if exists(select 1 from ${table(f.child)} c join ${table(f.parent)} t on ${join(f,"c","t")} where ${owns(f.parent,"t","owner")} and (${canonical}) is distinct from owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_FOREIGN_REFERENCE';end if;`;}).join("\n")}
 if not exists(select 1 from account_erasure.database_batches where request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and owner_id=owner and prepared_at is not null) then
  if exists(select 1 from public.creative_materials where owner_id=owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_FILE_PROOFS_REQUIRED';end if;
  if exists(select 1 from public.ai_private_results where user_id=owner) or exists(select 1 from public.ai_private_publications where user_id=owner)
    or exists(select 1 from public.ai_display_publications where user_id=owner) then
   if exists(select 1 from public.ai_private_results where user_id=owner and state<>'revoked') or not exists(
     select 1 from account_erasure.artifact_batches b where b.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and b.owner_id=owner and b.completed_at is not null
     and b.remaining_sources_sha256=(select encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(s.kind,s.resource_id,s.object_key,s.storage_identity,s.source_sha256) order by s.kind,s.resource_id),'[]'::jsonb)::text,'UTF8')),'hex') from account_erasure.artifact_sources(owner) s))
   then raise exception 'ACCOUNT_ERASURE_DATABASE_FILE_PROOFS_REQUIRED';end if;
  end if;
 end if;
end $$;
create function account_erasure.database_lock(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.database_base_context(owner) then raise exception 'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED';end if;
 lock table ${[...verified].sort().map(table).join(",")} in row exclusive mode;
 ${scope.filter(name=>incoming(name).length).map(name=>`perform t.ctid from ${table(name)} t where ${owns(name,"t","owner")} order by t.ctid for update;`).join("\n")}
end $$;
${scope.filter(name=>incoming(name).length).map(name=>{const keys=parentKeys(name);return `create function account_erasure.${dependencyFunction(name)}(${keys.map((_,i)=>`key${i} uuid`).join(",")}) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select account_erasure.database_delete_allowed(nullif(current_setting('app.account_id',true),'')::uuid) and not(${incoming(name).map(f=>`exists(select 1 from ${table(f.child)} c where ${f.pairs.map(p=>`c.${quote(p.child)}=$${keys.indexOf(p.parent)+1}`).join(" and ")})`).join(" or ")})$$;`;}).join("\n")}
create function account_erasure.database_guard_batch() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' or not account_erasure.database_base_context(NEW.owner_id) or NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid
 then raise exception 'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED';end if;
 if TG_OP='INSERT' then
  if NEW.spec_sha256<>'${databasePurgeSpecSha256}' or NEW.initial_rows<>account_erasure.database_remaining(NEW.owner_id) or NEW.removed_rows<>0 or NEW.prepared_at is not null or NEW.completed_at is not null
  then raise exception 'ACCOUNT_ERASURE_DATABASE_RECEIPT_INVALID';end if;
 else
  if (NEW.request_id,NEW.owner_id,NEW.spec_sha256,NEW.initial_rows) is distinct from (OLD.request_id,OLD.owner_id,OLD.spec_sha256,OLD.initial_rows)
   or OLD.completed_at is not null or NEW.removed_rows<OLD.removed_rows or NEW.removed_rows+account_erasure.database_remaining(NEW.owner_id)<>NEW.initial_rows
  then raise exception 'ACCOUNT_ERASURE_DATABASE_RECEIPT_INVALID';end if;
  if OLD.prepared_at is null then perform account_erasure.database_preflight(NEW.owner_id);NEW.prepared_at:=clock_timestamp();
  elsif NEW.prepared_at is distinct from OLD.prepared_at then raise exception 'ACCOUNT_ERASURE_DATABASE_RECEIPT_INVALID';end if;
 end if;
 if NEW.completed_at is not null then
  if NEW.prepared_at is null or account_erasure.database_remaining(NEW.owner_id)<>0 or NEW.removed_rows<>NEW.initial_rows then raise exception 'ACCOUNT_ERASURE_DATABASE_ROWS_REMAIN';end if;NEW.completed_at:=clock_timestamp();
 end if;return NEW;
end $$;
create trigger account_database_batch_guard before insert or update or delete on account_erasure.database_batches for each row execute function account_erasure.database_guard_batch();
revoke all on account_erasure.database_batches from public;
`;
const writeSql=`
create function account_erasure.database_guard_write() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare owners uuid[];target uuid;state text;begin
 ${databaseOwnerSpec.map((spec,i)=>`${i?"elsif":"if"} TG_TABLE_SCHEMA='${spec.relation.split(".")[0]}' and TG_TABLE_NAME='${spec.relation.split(".")[1]}' then
 owners:=array[]::uuid[];if TG_OP<>'INSERT' then owners:=owners||array[${ownerRecords(spec,"OLD").join(",")}];end if;
 if TG_OP<>'DELETE' then owners:=owners||array[${ownerRecords(spec,"NEW").join(",")}];end if;`).join("\n")}
 else raise exception 'ACCOUNT_ERASURE_DATABASE_SCOPE_REQUIRED';end if;
 if current_setting('role',true)='${role}' then
  if TG_OP<>'DELETE' or not(nullif(current_setting('app.account_id',true),'')::uuid=any(owners)) or not account_erasure.database_delete_allowed(nullif(current_setting('app.account_id',true),'')::uuid)
  then raise exception 'ACCOUNT_ERASURE_DATABASE_AUTHORITY_REQUIRED';end if;return OLD;
 end if;
 -- The original file eraser must still revoke the immutable private result during the private-data phase.
 if current_setting('role',true)='ido_account_erasure_worker' and TG_TABLE_SCHEMA='public' and TG_TABLE_NAME='ai_private_results' and TG_OP='UPDATE' then
  if NEW.user_id=OLD.user_id and NEW.state='revoked' and (to_jsonb(NEW)-array['state','revoked_at'])=(to_jsonb(OLD)-array['state','revoked_at'])
    and exists(select 1 from account_erasure.jobs j join public.account_deletion_requests d on d.id=j.request_id and d.user_id=j.user_id join public.profiles p on p.id=j.user_id
     where j.user_id=OLD.user_id and p.account_status='deletion_executing' and d.status='executing' and j.next_step='private_data' and j.state='leased' and j.lease_until>clock_timestamp()
      and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid)
  then return NEW;end if;
 end if;
 if cardinality(owners)=0 then raise exception 'ACCOUNT_ERASURE_DATABASE_OWNER_REQUIRED';end if;
 for target in select distinct id from unnest(owners) id where id is not null order by id loop
  select account_status into state from public.profiles where id=target for key share;
  if state is null or state not in ('active','deletion_scheduled') then raise exception 'ACCOUNT_ERASURE_DATABASE_OWNER_FROZEN';end if;
 end loop;
 if TG_OP='DELETE' then return OLD;end if;return NEW;
end $$;
${databaseOwnerSpec.map(spec=>`create trigger account_database_write_guard before insert or update or delete on ${table(spec.relation)} for each row execute function account_erasure.database_guard_write();
 grant select,delete on ${table(spec.relation)} to ${role};
 create policy account_database_access on ${table(spec.relation)} for all to ${role} using(account_erasure.database_base_context(${databaseOwnerExpression(spec,spec.relation.split(".")[1]!,"nullif(current_setting('app.account_id',true),'')::uuid")})) with check(false);
 create policy account_database_bound on ${table(spec.relation)} as restrictive for all to ${role} using(account_erasure.database_base_context(${databaseOwnerExpression(spec,spec.relation.split(".")[1]!,"nullif(current_setting('app.account_id',true),'')::uuid")})) with check(false);`).join("\n")}
grant usage on schema public,account_erasure,saved_work,designer_generation,output_review to ${role};
grant select(id,identity_issuer,identity_subject),update(updated_at) on public.profiles to ${role};
grant select on account_erasure.database_guard_bridges to ${role};
grant select,insert,update on account_erasure.database_batches to ${role};
do $$declare f record;begin for f in select p.oid::regprocedure signature from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'database_%' loop
 execute format('revoke all on function %s from public',f.signature);execute format('grant execute on function %s to ${role}',f.signature);end loop;end $$;

revoke all on account_erasure.database_schema from public;grant select on account_erasure.database_schema to ${role};
`;
const checksum=createHash("sha256").update(batchSql+writeSql+databasePurgeSpecSha256).digest("hex");
async function authority(tx:QueryExecutor){
 await tx.query("set local search_path=pg_catalog");
 const r=(await tx.query<{sha:string}>(databaseAuthoritySql)).rows[0];
 await tx.query("set local search_path=public,pg_catalog");if(!r?.sha)throw fail("SCHEMA_REQUIRED");return r.sha;
}
async function verifyAuthority(tx:QueryExecutor){const rows=(await tx.query<{version:number;checksum:string;authority:string}>("select version,checksum,authority from account_erasure.database_schema")).rows;if(rows.length!==1||rows[0]?.version!==1||rows[0].checksum!==checksum||rows[0].authority!==await authority(tx))throw fail("SCHEMA_CHANGED");}
export async function installAccountDatabaseErasure(db:Database){await db.run(async tx=>{
 await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='30s'");await tx.query("select pg_advisory_xact_lock(hashtextextended('account-database-erasure-v1',0))");
 await tx.query(`lock table ${[...verified].sort().map(table).join(",")} in share row exclusive mode`);
 if((await tx.query<{yes:boolean}>("select to_regclass('account_erasure.database_schema') is not null yes")).rows[0]?.yes){await verifyAuthority(tx);await verifySource(tx,true);await verifyTradeModule(tx);return;}
 await verifySource(tx,false);
 const existing=(await tx.query<{safe:boolean}>(`select not(rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreatedb or rolcreaterole or rolreplication) and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1`,[role])).rows;
 if(existing.length&&existing[0]?.safe!==true)throw fail("ROLE_UNSAFE");if(!existing.length)await tx.query(`create role ${role} nologin noinherit`);
 await tx.query(batchSql);await tx.query("create table account_erasure.database_schema(version integer primary key check(version=1),checksum text not null,authority text not null);");await installDatabaseDeleteBridges(tx);await tx.query(databaseBridgeMetadataSql);await tx.query(writeSql);
 await tx.query("insert into account_erasure.database_schema values(1,$1,$2)",[checksum,await authority(tx)]);await readVerifiedDatabaseDeleteBridges(tx);await verifyAuthority(tx);await verifySource(tx,true);await verifyTradeModule(tx);
});}
async function verifyTradeModule(tx:QueryExecutor){
 if((await tx.query<{present:boolean}>("select to_regclass('account_erasure.purchase_schema') is not null present")).rows[0]?.present)await verifyPurchaseAuthority(tx);
}
export interface AccountDatabaseErasureProgress{readonly scope:"remaining-ai-execution-records";readonly complete:boolean;readonly removedRows:number;readonly remainingRows:number;}
export function createPostgresAccountDatabaseEraser(db:Database){return {
 async preflight(c:AccountErasureClaim,signal:AbortSignal):Promise<void>{
  if(!['private_data','identity','database'].includes(c.nextStep))throw fail("CLAIM_INVALID");
  try{await db.run(async tx=>{
   signal.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);
   await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
   const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update",[c.userId])).rows[0];
   await verifyAuthority(tx);await verifySource(tx,true);await verifyTradeModule(tx);
   if(!p||p.identity_issuer!==c.identity.issuer||p.identity_subject!==c.identity.subject)throw fail("AUTHORITY_REQUIRED");
   await tx.query("select account_erasure.database_eligibility($1::uuid)",[c.userId]);signal.throwIfAborted();
  });}catch(e){if(e instanceof AccountErasureError)throw e;if(e instanceof Error&&/^ACCOUNT_ERASURE_DATABASE_[A-Z_]{1,100}$/u.test(e.message))throw new AccountErasureError(e.message);if(signal.aborted)throw fail("ABORTED");throw fail("STEP_UNCONFIRMED");}
 },
 async runBatch(c:AccountErasureClaim,signal:AbortSignal):Promise<AccountDatabaseErasureProgress>{
 const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;if(c.nextStep!=="database"||![c.userId,c.requestId,c.token].every(x=>uuid.test(x)))throw fail("CLAIM_INVALID");
 try{return await db.run(async tx=>{
  signal.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);
  await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
  const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from profiles where id=$1::uuid for update",[c.userId])).rows[0];await verifyAuthority(tx);
  if(!p||p.identity_issuer!==c.identity.issuer||p.identity_subject!==c.identity.subject||!(await tx.query<{ok:boolean}>("select account_erasure.database_base_context($1::uuid) ok",[c.userId])).rows[0]?.ok)throw fail("AUTHORITY_REQUIRED");
  await tx.query("select account_erasure.database_lock($1::uuid)",[c.userId]);await verifySource(tx,true);await verifyTradeModule(tx);await tx.query("select account_erasure.database_preflight($1::uuid)",[c.userId]);
  await tx.query("insert into account_erasure.database_batches(request_id,owner_id,spec_sha256,initial_rows) select $1::uuid,$2::uuid,$3,account_erasure.database_remaining($2::uuid) on conflict do nothing",[c.requestId,c.userId,databasePurgeSpecSha256]);
  const before=(await tx.query<{initial_rows:string;removed_rows:string;prepared_at:Date|null;completed_at:Date|null}>("select initial_rows,removed_rows,prepared_at,completed_at from account_erasure.database_batches where request_id=$1::uuid and owner_id=$2::uuid for update",[c.requestId,c.userId])).rows[0];if(!before)throw fail("RECEIPT_INVALID");
  if(!before.prepared_at)await tx.query("update account_erasure.database_batches set prepared_at=clock_timestamp() where request_id=$1::uuid",[c.requestId]);
  let budget=100,removed=0;if(!before.completed_at)for(const name of databaseDeletionOrder){signal.throwIfAborted();if(!budget)break;const keys=parentKeys(name),fk=keys.length?`and account_erasure.${dependencyFunction(name)}(${keys.map(k=>`t.${quote(k)}`).join(",")})`:"";
   const deleted=await tx.query(`delete from ${table(name)} where ctid in(select t.ctid from ${table(name)} t where ${owns(name,"t","$1::uuid")} ${fk} order by t.ctid limit $2)`,[c.userId,budget]);const n=integer(deleted.rowCount);budget-=n;removed+=n;
  }
  const left=integer((await tx.query<{n:string}>("select account_erasure.database_remaining($1::uuid) n",[c.userId])).rows[0]?.n);if(before.completed_at&&left)throw fail("ROWS_REAPPEARED");
  if(!before.completed_at)await tx.query("update account_erasure.database_batches set removed_rows=removed_rows+$2,completed_at=case when $3::bigint=0 then clock_timestamp() else null end where request_id=$1::uuid",[c.requestId,removed,left]);
  signal.throwIfAborted();return {scope:"remaining-ai-execution-records",complete:left===0,removedRows:integer(before.removed_rows)+removed,remainingRows:left};
 });}catch(cause){if(cause instanceof AccountErasureError)throw cause;if(cause instanceof Error&&/^ACCOUNT_ERASURE_DATABASE_[A-Z_]{1,100}$/u.test(cause.message))throw new AccountErasureError(cause.message);if(signal.aborted)throw fail("ABORTED");throw fail("STEP_UNCONFIRMED");}
}};}
