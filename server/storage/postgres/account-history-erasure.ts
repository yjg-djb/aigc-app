import {canonicalErasurePrivilegeSql} from "./account-erasure-privilege-sql.ts";
import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, type AccountErasureClaim } from "../../context/account-erasure.ts";
import { historyTables, historySourceCatalog } from "./account-history-erasure-catalog.ts";
import { erasureCatalogDigest, readErasureCatalog } from "./account-erasure-catalog.ts";

/** Nonfinancial working history only. Does not delete images, financial evidence, jobs or advance the account ledger. */
const role = "ido_account_history_erasure_worker";
const verified = historySourceCatalog.relations.map(t => `${t.schema}.${t.name}`);
const guards = historySourceCatalog.triggers.filter(t => ["prevent_ai_evidence_delete", "prevent_content_favorite_receipt_mutation", "guard_ai_template_usage_baseline"].includes(t.function));
const modifiedFunctions = [...new Set(guards.map(t => t.function))];
const fail = (code: string) => new AccountErasureError("ACCOUNT_ERASURE_HISTORY_" + code);
const count = (raw: unknown) => { const n = Number(raw); if (!Number.isSafeInteger(n) || n < 0) throw fail("COUNT_INVALID"); return n; };
const expected = erasureCatalogDigest(historySourceCatalog);
const children = (session: string) => historySourceCatalog.constraints.filter(k => k.type === "f" && k.referenced_relation === session && k.columns?.length === 1)
  .map(k => ({ table: `${k.schema}.${k.relation}`, column: historySourceCatalog.columns.find(c => c.schema === k.schema && c.relation === k.relation && c.position === k.columns![0])!.name }));
const sessionChildren = ["public.ai_design_sessions", "public.ai_display_sessions"].flatMap(table => children(table).map(c => ({ ...c, parent: table })));
async function source(tx: QueryExecutor, installed: boolean) {
  if (await readErasureCatalog(tx, { relations: verified, referenceTargets: historyTables,
    omittedTriggers: installed ? historyTables.map(relation => ({ relation, name: "account_history_write_guard" })) : [],
    omittedPolicies: installed ? historyTables.flatMap(relation => ["account_history_access", "account_history_bound"].map(name => ({ relation, name }))) : [],
    restoredTriggerFunctions: installed ? guards.map(t => ({ relation: `${t.schema}.${t.relation}`, name: t.name, sha256: t.function_sha256 })) : [],
  }) !== expected) throw fail("CATALOG_CHANGED");
}
const sql = `
create function account_erasure.history_context(owner uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id
  join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id where p.id=owner and p.account_domain='consumer'
  and p.account_status='deletion_executing' and d.status='executing' and j.next_step='database' and j.state='leased'
  and j.request_id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid
  and j.lease_until>clock_timestamp())
$$;
create function account_erasure.history_write_guard() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare owner uuid;state text;begin
 if current_setting('role',true)='${role}' then
  if TG_OP<>'DELETE' or not account_erasure.history_context(OLD.user_id) then raise exception 'ACCOUNT_ERASURE_HISTORY_AUTHORITY_REQUIRED';end if;return OLD;
 end if;
 if TG_OP<>'DELETE' then
  for owner in select distinct id from unnest(case when TG_OP='INSERT' then array[NEW.user_id] else array[OLD.user_id,NEW.user_id] end) id order by id loop
   select account_status into state from public.profiles where id=owner for key share;
   if state is null or state not in ('active','deletion_scheduled') then raise exception 'ACCOUNT_ERASURE_HISTORY_OWNER_FROZEN';end if;
  end loop;
 end if;
 if TG_OP='DELETE' then return OLD;end if;return NEW;
end $$;
create function account_erasure.history_lock(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.history_context(owner) then raise exception 'ACCOUNT_ERASURE_HISTORY_AUTHORITY_REQUIRED';end if;
 lock table ${[...verified].sort().join(",")} in row exclusive mode;
 perform id from public.ai_generation_jobs where user_id=owner order by id for update;
end $$;
create function account_erasure.history_preflight(owner uuid) returns void language plpgsql security definer set search_path=pg_catalog,public as $$begin
 if not account_erasure.history_context(owner) then raise exception 'ACCOUNT_ERASURE_HISTORY_AUTHORITY_REQUIRED';end if;
 if exists(select 1 from public.ai_generation_jobs where user_id=owner and status not in ('completed','failed','cancelled'))
 then raise exception 'ACCOUNT_ERASURE_HISTORY_ACTIVE_GENERATION';end if;
 if ${sessionChildren.map(c => `exists(select 1 from ${c.table} r join ${c.parent} s on s.id=r.${c.column} where (s.user_id=owner or r.user_id=owner) and s.user_id<>r.user_id)`).join(" or ")}
 then raise exception 'ACCOUNT_ERASURE_HISTORY_FOREIGN_REFERENCE';end if;
end $$;
create function account_erasure.history_remaining(owner uuid) returns bigint language sql stable as $$
 select ${historyTables.map(table => `(select count(*) from ${table} where user_id=owner)`).join("+")}
$$;
${modifiedFunctions.map(name => {
 const baseline = guards.find(t => t.function === name)!;
 return `do $guard$ declare definition text;injected text;begin
 select pg_get_functiondef('public.${name}()'::regprocedure) into definition;
 if encode(sha256(convert_to(definition,'UTF8')),'hex')<>'${baseline.function_sha256}' then raise exception 'ACCOUNT_ERASURE_HISTORY_GUARD_BASELINE_REQUIRED';end if;
 injected:='begin'||chr(10)||' if TG_OP=''DELETE'' and current_user=''${role}'' and TG_TABLE_SCHEMA=''public'' and TG_TABLE_NAME=any(array[${historyTables.map(t => "''"+t.split(".")[1]+"''").join(",")}]) then if account_erasure.history_context(OLD.user_id) then return OLD;end if;end if;';
 execute regexp_replace(definition,'\\mbegin\\M',injected,'i');end $guard$;`;
}).join("\n")}
create table account_erasure.history_batches(request_id uuid primary key references account_erasure.jobs(request_id),
 owner_id uuid not null references public.profiles(id),removed_rows bigint not null default 0 check(removed_rows>=0),completed_at timestamptz);
create function account_erasure.history_guard_batch() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and current_setting('role',true)='ido_account_proof_retention_worker' then if to_regprocedure('account_erasure.proof_delete_allowed(uuid)') is not null then if account_erasure.proof_delete_allowed(OLD.request_id) then return OLD;end if;end if;end if;
 if TG_OP='DELETE' or not account_erasure.history_context(NEW.owner_id) or NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid
 then raise exception 'ACCOUNT_ERASURE_HISTORY_AUTHORITY_REQUIRED';end if;
 if (TG_OP='INSERT' and (NEW.removed_rows<>0 or NEW.completed_at is not null)) or (TG_OP='UPDATE' and
  ((NEW.request_id,NEW.owner_id) is distinct from (OLD.request_id,OLD.owner_id) or OLD.completed_at is not null or NEW.removed_rows<OLD.removed_rows))
 then raise exception 'ACCOUNT_ERASURE_HISTORY_RECEIPT_INVALID';end if;
 if NEW.completed_at is not null then
  if account_erasure.history_remaining(NEW.owner_id)<>0 then raise exception 'ACCOUNT_ERASURE_HISTORY_ROWS_REMAIN';end if;NEW.completed_at:=clock_timestamp();
 end if;return NEW;
end $$;
create trigger account_history_batch_guard before insert or update or delete on account_erasure.history_batches for each row execute function account_erasure.history_guard_batch();
revoke all on account_erasure.history_batches from public;
grant usage on schema public,account_erasure to ${role};
grant select(id,identity_issuer,identity_subject),update(updated_at) on public.profiles to ${role};
grant select,insert,update on account_erasure.history_batches to ${role};
${historyTables.map(table => `create trigger account_history_write_guard before insert or update or delete on ${table} for each row execute function account_erasure.history_write_guard();
 grant select,delete on ${table} to ${role};
 create policy account_history_access on ${table} for all to ${role} using(account_erasure.history_context(user_id)) with check(account_erasure.history_context(user_id));
 create policy account_history_bound on ${table} as restrictive for all to ${role} using(account_erasure.history_context(user_id)) with check(account_erasure.history_context(user_id));`).join("\n")}
do $$declare f record;begin for f in select p.oid::regprocedure signature from pg_proc p where p.pronamespace='account_erasure'::regnamespace and p.proname like 'history_%' loop
 execute format('revoke all on function %s from public',f.signature);execute format('grant execute on function %s to ${role}',f.signature);end loop;end $$;
create table account_erasure.history_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on account_erasure.history_schema from public;grant select on account_erasure.history_schema to ${role};
`;
const checksum = createHash("sha256").update(sql).digest("hex");
async function authority(tx: QueryExecutor): Promise<string> {
 const row = (await tx.query<{ sha: string }>(canonicalErasurePrivilegeSql(`select encode(sha256(convert_to(jsonb_build_object(
  'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proowner,p.proacl) order by p.oid::regprocedure::text) from pg_proc p
    where (p.pronamespace='account_erasure'::regnamespace and p.proname like 'history_%') or (p.pronamespace='public'::regnamespace and p.proname=any($2::text[]))),
  'triggers',(select jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgrelid::regclass::text,t.tgname) from pg_trigger t
    where not t.tgisinternal and (t.tgname in ('account_history_write_guard','account_history_batch_guard') or t.tgrelid='account_erasure.history_batches'::regclass)),
  'policies',(select jsonb_agg(jsonb_build_array(p.polrelid::regclass::text,p.polname,p.polcmd,p.polroles,p.polpermissive,pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polrelid::regclass::text,p.polname)
    from pg_policy p where p.polname in ('account_history_access','account_history_bound')),
  'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relowner,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid::regclass::text) from pg_class c where c.oid::regclass::text=any($3::text[])),
  'columns',(select jsonb_agg(jsonb_build_array(a.attrelid::regclass::text,a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,a.attacl) order by a.attrelid::regclass::text,a.attnum)
    from pg_attribute a where a.attnum>0 and not a.attisdropped and a.attrelid in ('account_erasure.history_batches'::regclass,'account_erasure.jobs'::regclass)),
  'constraints',(select jsonb_agg(jsonb_build_array(k.conrelid::regclass::text,k.conname,pg_get_constraintdef(k.oid,true)) order by k.conrelid::regclass::text,k.conname) from pg_constraint k
    where k.conrelid in ('account_erasure.history_batches'::regclass,'account_erasure.jobs'::regclass)),
  'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolbypassrls,rolinherit,rolcreatedb,rolcreaterole,rolreplication) from pg_roles where rolname=$1),
  'role_parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid where m.member=(select oid from pg_roles where rolname=$1))
 )::text,'UTF8')),'hex') sha`), [role, modifiedFunctions, [...historyTables, "account_erasure.history_batches", "account_erasure.history_schema"]])).rows[0];
 if (!row?.sha) throw fail("SCHEMA_REQUIRED");return row.sha;
}
async function verifyAuthority(tx: QueryExecutor) {
 const rows = (await tx.query<{ version: number; checksum: string; authority: string }>("select version,checksum,authority from account_erasure.history_schema")).rows;
 if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== checksum || rows[0]?.authority !== await authority(tx)) throw fail("SCHEMA_CHANGED");
}
export async function installAccountHistoryErasure(db: Database) {
 await db.run(async tx => {
  await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='20s'");
  await tx.query("select pg_advisory_xact_lock(hashtextextended('account-history-erasure-v1',0))");
  await tx.query(`lock table ${[...verified].sort().join(",")} in share row exclusive mode`);
  if ((await tx.query<{ present: boolean }>("select to_regclass('account_erasure.history_schema') is not null present")).rows[0]?.present) {
   await verifyAuthority(tx);await source(tx,true);return;
  }
  await source(tx,false);
  const rows=(await tx.query<{ safe: boolean }>(`select not(rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreatedb or rolcreaterole or rolreplication)
   and not exists(select 1 from pg_auth_members where member=r.oid) safe from pg_roles r where rolname=$1`,[role])).rows;
  if(rows.length&&rows[0]?.safe!==true)throw fail("ROLE_UNSAFE");if(!rows.length)await tx.query(`create role ${role} nologin noinherit`);
  await tx.query(sql);await tx.query("insert into account_erasure.history_schema values(1,$1,$2)",[checksum,await authority(tx)]);
  await verifyAuthority(tx);await source(tx,true);
 });
}
export interface AccountHistoryErasureProgress { readonly scope: "nonfinancial-creation-history";readonly complete:boolean;readonly removedRows:number;readonly remainingRows:number; }
export function createPostgresAccountHistoryEraser(db:Database) {
 return { async runBatch(c:AccountErasureClaim,signal:AbortSignal):Promise<AccountHistoryErasureProgress> {
  const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
  if(c.nextStep!=="database"||![c.userId,c.requestId,c.token].every(v=>uuid.test(v)))throw fail("CLAIM_INVALID");
  try { return await db.run(async tx=>{
   signal.throwIfAborted();await tx.query(`set local role ${role};set local search_path=public,pg_catalog;set local lock_timeout='2s';set local statement_timeout='10s'`);
   await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)",[c.userId,c.requestId,c.token]);
   const p=(await tx.query<{identity_issuer:string;identity_subject:string}>("select identity_issuer,identity_subject from profiles where id=$1::uuid for update",[c.userId])).rows[0];
   await verifyAuthority(tx);
   if(!p||p.identity_issuer!==c.identity.issuer||p.identity_subject!==c.identity.subject||!(await tx.query<{ok:boolean}>("select account_erasure.history_context($1::uuid) ok",[c.userId])).rows[0]?.ok)throw fail("AUTHORITY_REQUIRED");
   await tx.query("select account_erasure.history_lock($1::uuid)",[c.userId]);await source(tx,true);
   await tx.query("select account_erasure.history_preflight($1::uuid)",[c.userId]);
   await tx.query("insert into account_erasure.history_batches(request_id,owner_id) values($1::uuid,$2::uuid) on conflict do nothing",[c.requestId,c.userId]);
   const before=(await tx.query<{removed_rows:string;completed_at:Date|null}>("select removed_rows,completed_at from account_erasure.history_batches where request_id=$1::uuid and owner_id=$2::uuid for update",[c.requestId,c.userId])).rows[0];
   if(!before)throw fail("RECEIPT_INVALID");let budget=100,removed=0;
   if(!before.completed_at)for(const table of historyTables){
    signal.throwIfAborted();if(!budget)break;
    const dependencies=sessionChildren.filter(k=>k.parent===table).map(k=>`and not exists(select 1 from ${k.table} r where r.${k.column}=t.id)`).join(" ");
    const result=await tx.query(`delete from ${table} where ctid in(select t.ctid from ${table} t where user_id=$1::uuid ${dependencies} order by t.ctid limit $2)`,[c.userId,budget]);
    const n=count(result.rowCount);budget-=n;removed+=n;
   }
   const left=count((await tx.query<{n:string}>("select account_erasure.history_remaining($1::uuid) n",[c.userId])).rows[0]?.n);
   if(before.completed_at&&left)throw fail("ROWS_REAPPEARED");
   if(!before.completed_at)await tx.query("update account_erasure.history_batches set removed_rows=removed_rows+$2,completed_at=case when $3::bigint=0 then clock_timestamp() else null end where request_id=$1::uuid",[c.requestId,removed,left]);
   signal.throwIfAborted();return {scope:"nonfinancial-creation-history",complete:left===0,removedRows:count(before.removed_rows)+removed,remainingRows:left};
  }); }catch(cause){
   if(cause instanceof AccountErasureError)throw cause;
   if(cause instanceof Error&&/^ACCOUNT_ERASURE_HISTORY_[A-Z_]{1,100}$/u.test(cause.message))throw new AccountErasureError(cause.message);
   if(signal.aborted)throw fail("ABORTED");throw fail("STEP_UNCONFIRMED");
  }
 } };
}
