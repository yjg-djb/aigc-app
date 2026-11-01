import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { AccountErasureError, type AccountErasureClaim } from "../../context/account-erasure.ts";
import { personalDataReportSha256, personalDataSourceCatalog } from "./account-personal-data-catalog.ts";

/** This module erases ONLY personal workspace rows. It is not an AccountDataEraser.
 * No installation at startup, no ledger advance, no profile tombstone or trade-history deletion. */
const scope = [
  "public.content_recommendation_items", "public.content_recommendation_sessions",
  "public.content_recommendation_dismissals", "designer_cart.receipts", "designer_cart.items",
  "designer_workspace.drafts", "public.cart_items", "public.commerce_cart_states",
  "public.account_action_idempotency", "public.account_data_export_jobs", "public.addresses",
  "public.notifications", "public.notification_preferences", "public.product_favorites",
  "public.viewing_history", "public.creative_user_profiles", "public.account_preferences", "public.account_roles",
] as const;
const verified = [...scope, "public.orders", "public.profiles", "public.account_deletion_requests"];
const fail = (code: string) => new AccountErasureError(`ACCOUNT_ERASURE_PERSONAL_${code}`);
const role = "ido_account_personal_erasure_worker";
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (typeof value === "object" && value !== null)
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b, "en")).map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  return JSON.stringify(value);
};
const digest = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex");
const expected = digest(personalDataSourceCatalog);

/** Same metadata expressions as the sealed observer; business values are never selected. */
async function sourceDigest(tx: QueryExecutor): Promise<string> {
  await tx.query("set local search_path=pg_catalog");
  const row = (await tx.query<{ catalog: object }>(`
    with relations as (
      select c.oid,n.nspname schema,c.relname name,c.relkind kind,c.relrowsecurity rls,c.relforcerowsecurity force_rls
      from pg_class c join pg_namespace n on n.oid=c.relnamespace where (n.nspname||'.'||c.relname)=any($1::text[])
        and c.relkind in ('r','p','v','m')
    ), columns as (
      select r.schema,r.name relation,a.attnum position,a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,
        case when d.oid is null then null else encode(sha256(convert_to(pg_get_expr(d.adbin,d.adrelid),'UTF8')),'hex') end default_sha256
      from relations r join pg_attribute a on a.attrelid=r.oid and a.attnum>0 and not a.attisdropped
      left join pg_attrdef d on d.adrelid=r.oid and d.adnum=a.attnum
    ), constraints as (
      select r.schema,r.name relation,k.conname name,k.contype type,k.conkey columns,k.confkey referenced_columns,
        k.confrelid::regclass::text referenced_relation,k.confdeltype on_delete,k.convalidated validated,
        encode(sha256(convert_to(pg_get_constraintdef(k.oid,true),'UTF8')),'hex') definition_sha256
      from pg_constraint k join relations r on r.oid=k.conrelid
    ), triggers as (
      select r.schema,r.name relation,t.tgname name,t.tgenabled enabled,p.proname function,p.prosecdef security_definer,
        encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') function_sha256,
        encode(sha256(convert_to(pg_get_triggerdef(t.oid,true),'UTF8')),'hex') trigger_sha256
      from pg_trigger t join relations r on r.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
      where not t.tgisinternal and t.tgname<>'account_personal_write_guard'
    ), policies as (
      select r.schema,r.name relation,p.polname name,p.polcmd command,p.polpermissive permissive,p.polroles roles,
        encode(sha256(convert_to(coalesce(pg_get_expr(p.polqual,p.polrelid),'')||'|'||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),''),'UTF8')),'hex') expression_sha256
      from pg_policy p join relations r on r.oid=p.polrelid
      where p.polname not in ('account_personal_bound','account_personal_access')
    ), incoming as (
      select n.nspname schema,c.relname relation,k.conname name,k.contype type,k.conkey columns,k.confkey referenced_columns,
        k.confrelid::regclass::text referenced_relation,k.confdeltype on_delete,k.convalidated validated,
        encode(sha256(convert_to(pg_get_constraintdef(k.oid,true),'UTF8')),'hex') definition_sha256
      from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace
      where k.contype='f' and k.confrelid::regclass::text=any($2::text[])
    ) select jsonb_build_object(
      'relations',(select coalesce(jsonb_agg(to_jsonb(r)-'oid' order by schema,name),'[]'::jsonb) from relations r),
      'columns',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,position),'[]'::jsonb) from columns r),
      'constraints',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from constraints r),
      'triggers',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from triggers r),
      'policies',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from policies r),
      'incoming',(select coalesce(jsonb_agg(to_jsonb(r) order by schema,relation,name),'[]'::jsonb) from incoming r)
    ) catalog`, [verified, scope])).rows[0];
  await tx.query("set local search_path=public,pg_catalog");
  if (!row) throw fail("CATALOG_REQUIRED");
  return digest(row.catalog);
}

const ownerExpression = (table: string, alias: string) => table === "public.content_recommendation_items"
  ? `(select s.viewer_id from public.content_recommendation_sessions s where s.id=${alias}.session_id)`
  : `${alias}.${table === "public.content_recommendation_sessions" ? "viewer_id" : "user_id"}`;
const ownerPredicate = (table: string) => table === "public.content_recommendation_items"
  ? "t.session_id in (select s.id from public.content_recommendation_sessions s where s.viewer_id=$1::uuid)"
  : `${ownerExpression(table, "t")}=$1::uuid`;

// Freeze barrier applies to all writers, not only API authorization. Profile row locks drain
// earlier writes and prevent a late, previously authorized request from repopulating these tables.
const sql = `
create function account_erasure.personal_context(owner uuid) returns boolean language sql stable security definer
 set search_path=pg_catalog,public as $$
 select current_setting('role',true)='${role}' and owner=nullif(current_setting('app.account_id',true),'')::uuid
 and exists(select 1 from public.profiles p join public.account_deletion_requests d on d.user_id=p.id
   join account_erasure.jobs j on j.request_id=d.id and j.user_id=p.id
   where p.id=owner and p.account_domain='consumer' and p.account_status='deletion_executing' and d.status='executing'
   and d.id=nullif(current_setting('app.erasure_request',true),'')::uuid and j.next_step='database' and j.state='leased'
   and j.token=nullif(current_setting('app.erasure_token',true),'')::uuid and j.lease_until>clock_timestamp())
$$;
create function account_erasure.guard_personal_write() returns trigger language plpgsql security definer
 set search_path=pg_catalog,public as $$
declare previous_owner uuid; next_owner uuid; checked_owner uuid; state text;begin
 -- Read only owner keys. Never serialize an export, draft or notification's whole private payload.
 if TG_TABLE_SCHEMA='public' and TG_TABLE_NAME='content_recommendation_items' then
   if TG_OP<>'INSERT' then select viewer_id into previous_owner from public.content_recommendation_sessions where id=OLD.session_id; end if;
   if TG_OP<>'DELETE' then select viewer_id into next_owner from public.content_recommendation_sessions where id=NEW.session_id; end if;
 elsif TG_TABLE_SCHEMA='public' and TG_TABLE_NAME='content_recommendation_sessions' then
   if TG_OP<>'INSERT' then previous_owner:=OLD.viewer_id; end if;
   if TG_OP<>'DELETE' then next_owner:=NEW.viewer_id; end if;
 else
   if TG_OP<>'INSERT' then previous_owner:=OLD.user_id; end if;
   if TG_OP<>'DELETE' then next_owner:=NEW.user_id; end if;
 end if;
 if current_setting('role',true)='${role}' then
   if TG_OP<>'DELETE' and (TG_TABLE_SCHEMA<>'public' or TG_TABLE_NAME<>'commerce_cart_states') then
     raise exception 'ACCOUNT_ERASURE_PERSONAL_WRITE_FORBIDDEN'; end if;
   if not account_erasure.personal_context(coalesce(next_owner,previous_owner))
      or (previous_owner is not null and next_owner is not null and previous_owner<>next_owner) then
     raise exception 'ACCOUNT_ERASURE_PERSONAL_AUTHORITY_REQUIRED'; end if;
 elsif TG_OP<>'DELETE' then
   for checked_owner in select distinct id from unnest(array[previous_owner,next_owner]) id where id is not null order by id loop
     select account_status into state from public.profiles where id=checked_owner for key share;
     if state is null or state not in ('active','deletion_scheduled') then raise exception 'ACCOUNT_ERASURE_PERSONAL_OWNER_FROZEN'; end if;
   end loop;
 end if;
 if TG_OP='DELETE' then return OLD; end if; return NEW;
end $$;
create function account_erasure.personal_remaining(owner uuid) returns bigint language sql stable as $$
 select ${scope.map(table => `(select count(*) from ${table} t where ${ownerPredicate(table).replace("$1", "owner")})`).join("+\n")}
$$;
-- A boolean-only cross-owner integrity check. No caller-supplied SQL, row contents or mutations.
-- Definer lookup is necessary: an owner-only orders policy would hide a conflicting foreign reference.
create function account_erasure.personal_address_conflict(owner uuid) returns boolean language sql stable security definer
 set search_path=pg_catalog,public as $$
 select not account_erasure.personal_context(owner) or exists(
   select 1 from public.orders o join public.addresses a on a.id=o.address_id where a.user_id=owner and o.user_id<>owner)
$$;
create function account_erasure.personal_lock_catalog(owner uuid) returns void language plpgsql security definer
 set search_path=pg_catalog,public as $$begin
 if not account_erasure.personal_context(owner) then raise exception 'ACCOUNT_ERASURE_PERSONAL_AUTHORITY_REQUIRED'; end if;
 -- Fixed table locks prevent a concurrent new column/FK/policy from racing between review and DML.
 lock table ${[...verified].sort().join(",")} in row exclusive mode;
 -- Address row locks also block a new foreign-key reference after the conflict preflight.
 perform a.id from public.addresses a where a.user_id=owner order by a.id for update;
 perform o.id from public.orders o join public.addresses a on a.id=o.address_id where a.user_id=owner order by o.id for update of o;
end $$;
create table account_erasure.personal_batches(
 request_id uuid primary key references account_erasure.jobs(request_id),
 owner_id uuid not null references public.profiles(id), scope text not null check(scope='personal-workspace-database-rows'),
 report_sha256 text not null check(report_sha256='${personalDataReportSha256}'),
 removed_rows bigint not null check(removed_rows>=0), completed_at timestamptz,
 updated_at timestamptz not null default clock_timestamp()
);
create function account_erasure.guard_personal_batch() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' or not account_erasure.personal_context(NEW.owner_id)
   or NEW.request_id is distinct from nullif(current_setting('app.erasure_request',true),'')::uuid then
   raise exception 'ACCOUNT_ERASURE_PERSONAL_AUTHORITY_REQUIRED'; end if;
 if (TG_OP='INSERT' and (NEW.completed_at is not null or NEW.removed_rows<>0))
   or (TG_OP='UPDATE' and ((to_jsonb(NEW)-array['removed_rows','completed_at','updated_at']) is distinct from
     (to_jsonb(OLD)-array['removed_rows','completed_at','updated_at']) or NEW.removed_rows<OLD.removed_rows or OLD.completed_at is not null)) then
   raise exception 'ACCOUNT_ERASURE_PERSONAL_RECEIPT_INVALID'; end if;
 if NEW.completed_at is not null then
   if account_erasure.personal_remaining(NEW.owner_id)<>0 then raise exception 'ACCOUNT_ERASURE_PERSONAL_ROWS_REMAIN'; end if;
   NEW.completed_at:=clock_timestamp();
 end if;
 NEW.updated_at:=clock_timestamp();return NEW;
end $$;
create trigger account_personal_batch_guard before insert or update or delete on account_erasure.personal_batches
 for each row execute function account_erasure.guard_personal_batch();
revoke all on account_erasure.personal_batches from public;
grant usage on schema public,account_erasure,designer_cart,designer_workspace to ${role};
grant select(id,identity_issuer,identity_subject) on public.profiles to ${role};
grant update(updated_at) on public.profiles to ${role};
grant select,insert,update on account_erasure.personal_batches to ${role};
revoke all on function account_erasure.personal_context(uuid),
 account_erasure.personal_remaining(uuid),account_erasure.personal_address_conflict(uuid),
 account_erasure.personal_lock_catalog(uuid),
 account_erasure.guard_personal_write(),account_erasure.guard_personal_batch() from public;
grant execute on function account_erasure.personal_context(uuid),
 account_erasure.personal_remaining(uuid),account_erasure.personal_address_conflict(uuid),
 account_erasure.personal_lock_catalog(uuid),
 account_erasure.guard_personal_write(),account_erasure.guard_personal_batch() to ${role};
${scope.map(table => `
 create trigger account_personal_write_guard before insert or update or delete on ${table}
   for each row execute function account_erasure.guard_personal_write();
 grant select,delete on ${table} to ${role};
 create policy account_personal_access on ${table} for all to ${role}
   using(account_erasure.personal_context(${ownerExpression(table, table.split(".")[1]!)}))
   with check(account_erasure.personal_context(${ownerExpression(table, table.split(".")[1]!)}));
 create policy account_personal_bound on ${table} as restrictive for all to ${role}
   using(account_erasure.personal_context(${ownerExpression(table, table.split(".")[1]!)}))
   with check(account_erasure.personal_context(${ownerExpression(table, table.split(".")[1]!)}));`).join("\n")}
-- Existing cart trigger rotates its version on DELETE; keep it enabled and narrowly grant its side effect.
grant insert,update on public.commerce_cart_states to ${role};
create table account_erasure.personal_schema(version integer primary key check(version=1),checksum text not null,authority text not null);
revoke all on account_erasure.personal_schema from public;
grant select on account_erasure.personal_schema to ${role};
`;
const checksum = createHash("sha256").update(sql).digest("hex");

async function authority(tx: QueryExecutor): Promise<string> {
  const row = (await tx.query<{ sha: string }>(`select encode(sha256(convert_to(jsonb_build_object(
    'functions',(select jsonb_agg(jsonb_build_array(pg_get_functiondef(p.oid),p.proacl) order by p.proname) from pg_proc p
      where p.pronamespace='account_erasure'::regnamespace and p.proname in
      ('personal_context','personal_remaining','personal_address_conflict','personal_lock_catalog','guard_personal_write','guard_personal_batch')),
    'triggers',(select jsonb_agg(jsonb_build_array(t.tgrelid::regclass::text,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid,true)) order by t.tgrelid::regclass::text,t.tgname)
      from pg_trigger t where not t.tgisinternal and t.tgname in ('account_personal_write_guard','account_personal_batch_guard')),
    'policies',(select jsonb_agg(jsonb_build_array(p.polrelid::regclass::text,p.polname,p.polcmd,p.polpermissive,p.polroles,
      pg_get_expr(p.polqual,p.polrelid),pg_get_expr(p.polwithcheck,p.polrelid)) order by p.polrelid::regclass::text,p.polname)
      from pg_policy p where p.polname in ('account_personal_access','account_personal_bound')),
    'columns',(select jsonb_agg(jsonb_build_array(a.attname,a.atttypid::regtype::text,a.attnotnull,a.attacl) order by a.attnum)
      from pg_attribute a where a.attrelid='account_erasure.personal_batches'::regclass and a.attnum>0 and not a.attisdropped),
    'constraints',(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid='account_erasure.personal_batches'::regclass),
    'ledger',(select jsonb_agg(pg_get_constraintdef(k.oid,true) order by k.conname) from pg_constraint k where k.conrelid='account_erasure.jobs'::regclass),
    'ledger_columns',(select jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull) order by a.attnum)
      from pg_attribute a where a.attrelid='account_erasure.jobs'::regclass and a.attnum>0 and not a.attisdropped),
    'access',(select jsonb_agg(jsonb_build_array(c.oid::regclass::text,c.relacl,c.relrowsecurity,c.relforcerowsecurity) order by c.oid::regclass::text)
      from pg_class c where c.oid::regclass::text=any($2::text[])),
    'role_parents',(select jsonb_agg(r.rolname order by r.rolname) from pg_auth_members m join pg_roles r on r.oid=m.roleid
      where m.member=(select oid from pg_roles where rolname=$1)),
    'role',(select jsonb_build_array(rolcanlogin,rolsuper,rolbypassrls,rolinherit,rolcreaterole,rolcreatedb,rolreplication) from pg_roles where rolname=$1)
  )::text,'UTF8')),'hex') sha`, [role, [...scope, "public.profiles", "account_erasure.jobs", "account_erasure.personal_batches", "account_erasure.personal_schema"]])).rows[0];
  if (!row?.sha) throw fail("SCHEMA_REQUIRED");
  return row.sha;
}

async function verifyAuthority(tx: QueryExecutor): Promise<void> {
  const rows = (await tx.query<{ version: number; checksum: string; authority: string }>("select version,checksum,authority from account_erasure.personal_schema")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0]?.checksum !== checksum || rows[0]?.authority !== await authority(tx)) throw fail("SCHEMA_CHANGED");
}
async function verify(tx: QueryExecutor): Promise<void> {
  if (await sourceDigest(tx) !== expected) throw fail("CATALOG_CHANGED");
  await verifyAuthority(tx);
}

/** Maintenance-only installer, with the actual server metadata as a reviewed baseline. */
export async function installAccountPersonalDataErasure(db: Database): Promise<void> {
  await db.run(async tx => {
    await tx.query("set local search_path=public,pg_catalog;set local lock_timeout='3s';set local statement_timeout='20s'");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account-personal-erasure-v1',0))");
    await tx.query(`lock table ${[...verified].sort().join(",")} in share row exclusive mode`);
    if ((await tx.query<{ present: boolean }>("select to_regclass('account_erasure.personal_schema') is not null present")).rows[0]?.present) { await verify(tx); return; }
    if (await sourceDigest(tx) !== expected) throw fail("CATALOG_CHANGED");
    const roles = (await tx.query<{ safe: boolean }>(`select not (rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)
      and not exists(select 1 from pg_auth_members where member=pg_roles.oid) safe from pg_roles where rolname=$1`, [role])).rows;
    if (roles.length && roles[0]?.safe !== true) throw fail("ROLE_UNSAFE");
    if (!roles.length) await tx.query(`create role ${role} nologin noinherit`);
    await tx.query(sql);
    await tx.query("insert into account_erasure.personal_schema values(1,$1,$2)", [checksum, await authority(tx)]);
    await verify(tx);
  });
}

export interface AccountPersonalDataProgress {
  readonly scope: "personal-workspace-database-rows";
  readonly complete: boolean;
  readonly remainingRows: number;
  readonly removedRows: number;
}
const integer = (value: unknown) => { const n = Number(value); if (!Number.isSafeInteger(n) || n < 0) throw fail("COUNT_INVALID"); return n; };
export function createPostgresAccountPersonalDataEraser(db: Database) {
  return {
    /** At most 100 directly deleted rows per transaction. Existing FK/trigger effects stay enabled. */
    async runBatch(claim: AccountErasureClaim, signal: AbortSignal): Promise<AccountPersonalDataProgress> {
      const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
      if (![claim.userId, claim.requestId, claim.token].every(id => uuid.test(id)) || claim.nextStep !== "database") throw fail("CLAIM_INVALID");
      try {
        return await db.run(async tx => {
          signal.throwIfAborted();
          await tx.query(`set local lock_timeout='2s';set local statement_timeout='10s';set local search_path=public,pg_catalog;set local role ${role}`);
          await tx.query("select set_config('app.account_id',$1,true),set_config('app.erasure_request',$2,true),set_config('app.erasure_token',$3,true)", [claim.userId, claim.requestId, claim.token]);
          const p = (await tx.query<{ identity_issuer: string; identity_subject: string }>("select identity_issuer,identity_subject from public.profiles where id=$1::uuid for update", [claim.userId])).rows[0];
          // Inspect privileged functions before calling them; inspect source tables again after locks.
          await verifyAuthority(tx);
          if (!p || p.identity_issuer !== claim.identity.issuer || p.identity_subject !== claim.identity.subject
            || !(await tx.query<{ allowed: boolean }>("select account_erasure.personal_context($1::uuid) allowed", [claim.userId])).rows[0]?.allowed) throw fail("AUTHORITY_REQUIRED");
          await tx.query("select account_erasure.personal_lock_catalog($1::uuid)", [claim.userId]);
          await verify(tx);
          // Other actors' references to this address cannot be silently mutated as a side effect.
          // A temporary cross-owner read is performed by a fixed security-definer guard below, not an RLS bypass here.
          if ((await tx.query<{ blocked: boolean }>("select account_erasure.personal_address_conflict($1::uuid) blocked", [claim.userId])).rows[0]?.blocked !== false) throw fail("ADDRESS_REFERENCE_CONFLICT");
          await tx.query(`insert into account_erasure.personal_batches(request_id,owner_id,scope,report_sha256,removed_rows)
            values($1::uuid,$2::uuid,'personal-workspace-database-rows',$3,0) on conflict do nothing`, [claim.requestId, claim.userId, personalDataReportSha256]);
          const before = (await tx.query<{ completed_at: Date | null; removed_rows: string }>("select completed_at,removed_rows from account_erasure.personal_batches where request_id=$1::uuid and owner_id=$2::uuid for update", [claim.requestId, claim.userId])).rows[0];
          if (!before) throw fail("RECEIPT_INVALID");
          let budget = 100, removed = 0;
          const remaining = async () => integer((await tx.query<{ n: string }>("select account_erasure.personal_remaining($1::uuid) n", [claim.userId])).rows[0]?.n);
          if (!before.completed_at) {
            for (const table of scope) {
              signal.throwIfAborted();
              if (!budget) break;
              const childGuard = table === "public.content_recommendation_sessions"
                ? "and not exists(select 1 from public.content_recommendation_items i where i.session_id=t.id)" : "";
              const result = await tx.query(`delete from ${table} where ctid in
                (select t.ctid from ${table} t where ${ownerPredicate(table)} ${childGuard} order by t.ctid limit $2)`, [claim.userId, budget]);
              const n = integer(result.rowCount); budget -= n; removed += n;
            }
            const left = await remaining();
            await tx.query(`update account_erasure.personal_batches set removed_rows=removed_rows+$2,
              completed_at=case when $3::bigint=0 then clock_timestamp() else null end where request_id=$1::uuid`, [claim.requestId, removed, left]);
            signal.throwIfAborted();
            return { scope: "personal-workspace-database-rows", complete: left === 0, remainingRows: left, removedRows: integer(before.removed_rows) + removed };
          }
          const left = await remaining();
          if (left !== 0) throw fail("ROWS_REAPPEARED");
          return { scope: "personal-workspace-database-rows", complete: true, remainingRows: 0, removedRows: integer(before.removed_rows) };
        });
      } catch (cause) {
        if (cause instanceof AccountErasureError) throw cause;
        if (cause instanceof Error && /^ACCOUNT_ERASURE_PERSONAL_[A-Z_]{1,100}$/u.test(cause.message)) throw new AccountErasureError(cause.message);
        if (signal.aborted) throw fail("ABORTED");
        throw fail("STEP_UNCONFIRMED");
      }
    },
  };
}
