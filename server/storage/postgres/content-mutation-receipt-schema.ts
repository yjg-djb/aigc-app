import { createHash } from "node:crypto";
import { contentError } from "../../context/content-community.ts";
import type { Database, QueryExecutor } from "../../core/database.ts";

const unavailable = () => contentError("作品原操作回执结构未就绪", 503, "CONTENT_MUTATION_RECEIPT_SCHEMA_REQUIRED");
/** Trusted SQL expression for the fixed event alias; retain PG microseconds in UTC. */
export const contentMutationEventSnapshotSql = `(to_jsonb(e) || jsonb_build_object('created_at',to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')))`;
// Keep the v1 definition exact so existing installations can be authenticated before upgrading.
// Each V3 permit is private to an owner-only fixed procedure and expires with this transaction.
const isolatedPermit = ` or exists(
     select 1 from account_deletion_runtime.erasure_permits permit
      where permit.xid=pg_current_xact_id() and permit.request=r.id and permit.owner_id=r.user_id
    )`;
type ReceiptVersion = 1 | 2 | 3;
const completedErasureBranch = (version: ReceiptVersion) => `  -- The worker holds both rows and finishes this request in the SAME transaction.
  -- An event-only delete, a forged setting or a direct receipt DELETE is insufficient.
  if pg_trigger_depth()>1 and exists(
   select 1 from public.account_deletion_requests r
   join public.profiles p on p.id=r.user_id
   join public.creation_projects c on c.id=old.creation_id and c.user_id=p.id
   join pg_catalog.pg_roles executor on executor.rolname=coalesce(nullif(current_setting('role'),'none'),session_user)
   join pg_catalog.pg_class requests on requests.oid='public.account_deletion_requests'::regclass
   where (executor.rolsuper or executor.rolbypassrls or
    (not requests.relforcerowsecurity and pg_has_role(executor.oid,requests.relowner,'USAGE'))${version === 3 ? isolatedPermit : ""})
    and r.id::text=current_setting('app.content_erasure_request',true)
    and r.user_id=old.owner_id and r.status='completed' and p.account_status='deleted'
    and c.publication_status='deleted' and c.visibility='private'
  ) and (
   (old.creation_event_id is not null and not exists(select 1 from public.content_creation_events where id=old.creation_event_id))
   or (old.publication_event_id is not null and not exists(select 1 from public.content_publication_events where id=old.publication_event_id))
  ) then return old; end if;
`;
function receiptGuardBody(version: ReceiptVersion) {
  return `
declare evidence record; current_creation public.creation_projects%rowtype;
begin
 if tg_op='UPDATE' then raise exception 'CONTENT_MUTATION_RECEIPT_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='DELETE' then
  -- Losing only the event must not forget the idempotency key. Parent/account
  -- erasure retains its existing cascade; RLS-hidden parents are not absent.
  if pg_trigger_depth()>1 and (
   not exists(select 1 from public.creation_projects where id=old.creation_id)
   or not exists(select 1 from public.profiles where id=old.owner_id)) then return old; end if;
${version >= 2 ? completedErasureBranch(version) : ""}  raise exception 'CONTENT_MUTATION_RECEIPT_IMMUTABLE' using errcode='23514';
 end if;
 if nullif(current_setting('app.account_id',true),'')::uuid is distinct from new.owner_id then
  raise exception 'CONTENT_MUTATION_RECEIPT_OWNER_INVALID' using errcode='23514'; end if;
 select * into current_creation from public.creation_projects where id=new.creation_id and user_id=new.owner_id;
 if not found or not exists(select 1 from public.profiles where id=new.owner_id and account_status='active') then
  raise exception 'CONTENT_MUTATION_RECEIPT_OWNER_INVALID' using errcode='23514'; end if;
 if new.action='create' then
  select creation_id,user_id actor_id,action,source_event_key,request_fingerprint,0 as to_version,'draft'::text as to_status,${contentMutationEventSnapshotSql} snapshot
   into evidence from public.content_creation_events e where id=new.creation_event_id;
 else
  select creation_id,actor_id,action,source_event_key,request_fingerprint,to_version,to_status,${contentMutationEventSnapshotSql} snapshot
   into evidence from public.content_publication_events e where id=new.publication_event_id and actor_role='consumer';
 end if;
 if not found or evidence.creation_id is distinct from new.creation_id or evidence.actor_id is distinct from new.owner_id
  or evidence.action is distinct from (case new.action when 'withdraw' then 'delete' else new.action end)
  or evidence.source_event_key is distinct from new.source_event_key
  or evidence.request_fingerprint is distinct from new.event_fingerprint
  or evidence.snapshot is distinct from new.event_snapshot
  or new.response_item->>'id' is distinct from new.creation_id::text
  or new.response_item->'publication_version' is distinct from to_jsonb(evidence.to_version)
  or new.response_item->>'publication_status' is distinct from evidence.to_status
  or new.response_item->'publication_version' is distinct from to_jsonb(current_creation.publication_version)
  or new.response_item->>'publication_status' is distinct from current_creation.publication_status
  or new.response_item->>'creation_status' is distinct from current_creation.status
  or new.response_item->>'visibility' is distinct from current_creation.visibility
  or new.response_item->>'moderation_status' is distinct from current_creation.moderation_status
  or new.response_item->'payload' is distinct from current_creation.payload then
  raise exception 'CONTENT_MUTATION_RECEIPT_BINDING_INVALID' using errcode='23514'; end if;
 if array(select jsonb_object_keys(new.response_item) order by 1) is distinct from
  array(select unnest(array['id','product_id','title','body','kind','creation_status','publication_status','moderation_status','visibility',
   'policy_decision','review_note','publication_version','cover_asset_ref','video_asset_ref','related_product_ids','published_at','created_at','updated_at','payload']) order by 1) then
  raise exception 'CONTENT_MUTATION_RECEIPT_BINDING_INVALID' using errcode='23514'; end if;
 return new;
end; `;
}

function receiptSchemaSql(version: ReceiptVersion) {
  return `
create schema content_mutation_receipts;
create table content_mutation_receipts.schema_version(version integer primary key check(version=${version}),checksum text not null);
create table content_mutation_receipts.receipts(
 source_event_key text primary key,
 owner_id uuid not null references public.profiles(id) on delete cascade,
 creation_id uuid not null references public.creation_projects(id) on delete cascade,
 action text not null,
 creation_event_id uuid unique references public.content_creation_events(id) on delete cascade,
 publication_event_id uuid unique references public.content_publication_events(id) on delete cascade,
 request_intent jsonb not null,
 request_fingerprint text not null,
 event_fingerprint text not null,
 event_snapshot jsonb not null,
 response_status smallint not null,
 response_item jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 constraint receipt_action_check check(action in('create','publish','withdraw')),
 constraint receipt_event_check check((action='create' and creation_event_id is not null and publication_event_id is null and response_status=201)
  or (action in('publish','withdraw') and creation_event_id is null and publication_event_id is not null and response_status=200)),
 constraint receipt_intent_check check(jsonb_typeof(request_intent)='object' and octet_length(request_intent::text)<=131072),
 constraint receipt_fingerprint_check check(request_fingerprint ~ '^[a-f0-9]{64}$' and event_fingerprint ~ '^[a-f0-9]{64}$'),
 constraint receipt_event_snapshot_check check(jsonb_typeof(event_snapshot)='object' and octet_length(event_snapshot::text)<=131072),
 constraint receipt_response_check check(jsonb_typeof(response_item)='object' and octet_length(response_item::text)<=262144)
);
alter table content_mutation_receipts.receipts enable row level security;
create policy receipt_owner on content_mutation_receipts.receipts using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
create function content_mutation_receipts.guard_receipt() returns trigger language plpgsql security definer
 set search_path=pg_catalog,public set row_security=off as $$${receiptGuardBody(version)}$$;
create trigger receipt_guard before insert or update or delete on content_mutation_receipts.receipts
 for each row execute function content_mutation_receipts.guard_receipt();
revoke all on schema content_mutation_receipts from public;
revoke all on all tables in schema content_mutation_receipts from public;
revoke all on all functions in schema content_mutation_receipts from public;
`;
}
export const contentMutationReceiptV1Sql = receiptSchemaSql(1);
export const contentMutationReceiptV1Checksum = createHash("sha256").update(contentMutationReceiptV1Sql).digest("hex");
export const contentMutationReceiptSql = receiptSchemaSql(2);
export const contentMutationReceiptChecksum = createHash("sha256").update(contentMutationReceiptSql).digest("hex");

export const isolatedReceiptChecksum = createHash("sha256").update(receiptSchemaSql(3)).digest("hex");

const columns = [
  ["source_event_key", "text", true, null], ["owner_id", "uuid", true, null], ["creation_id", "uuid", true, null],
  ["action", "text", true, null], ["creation_event_id", "uuid", false, null], ["publication_event_id", "uuid", false, null],
  ["request_intent", "jsonb", true, null], ["request_fingerprint", "text", true, null], ["event_fingerprint", "text", true, null],
  ["event_snapshot", "jsonb", true, null],
  ["response_status", "smallint", true, null], ["response_item", "jsonb", true, null],
  ["created_at", "timestamp with time zone", true, "clock_timestamp()"],
];
const checks: Readonly<Record<string, string>> = {
  receipt_action_check: "CHECK ((action = ANY (ARRAY['create'::text, 'publish'::text, 'withdraw'::text])))",
  receipt_event_check: "CHECK ((((action = 'create'::text) AND (creation_event_id IS NOT NULL) AND (publication_event_id IS NULL) AND (response_status = 201)) OR ((action = ANY (ARRAY['publish'::text, 'withdraw'::text])) AND (creation_event_id IS NULL) AND (publication_event_id IS NOT NULL) AND (response_status = 200))))",
  receipt_intent_check: "CHECK (((jsonb_typeof(request_intent) = 'object'::text) AND (octet_length((request_intent)::text) <= 131072)))",
  receipt_fingerprint_check: "CHECK (((request_fingerprint ~ '^[a-f0-9]{64}$'::text) AND (event_fingerprint ~ '^[a-f0-9]{64}$'::text)))",
  receipt_event_snapshot_check: "CHECK (((jsonb_typeof(event_snapshot) = 'object'::text) AND (octet_length((event_snapshot)::text) <= 131072)))",
  receipt_response_check: "CHECK (((jsonb_typeof(response_item) = 'object'::text) AND (octet_length((response_item)::text) <= 262144)))",
};
const keys: Readonly<Record<string, string>> = {
  receipts_pkey: "PRIMARY KEY (source_event_key)",
  receipts_creation_event_id_key: "UNIQUE (creation_event_id)",
  receipts_publication_event_id_key: "UNIQUE (publication_event_id)",
  receipts_owner_id_fkey: "FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE",
  receipts_creation_id_fkey: "FOREIGN KEY (creation_id) REFERENCES creation_projects(id) ON DELETE CASCADE",
  receipts_creation_event_id_fkey: "FOREIGN KEY (creation_event_id) REFERENCES content_creation_events(id) ON DELETE CASCADE",
  receipts_publication_event_id_fkey: "FOREIGN KEY (publication_event_id) REFERENCES content_publication_events(id) ON DELETE CASCADE",
};

/** Read-only and fail closed, including partial installations and changed guards. */
export async function verifyContentMutationReceiptSchema(tx: QueryExecutor): Promise<void> {
  await verifiedVersion(tx);
}

async function verifiedVersion(tx: QueryExecutor): Promise<ReceiptVersion> {
  try {
    if ((await tx.query<{ present: boolean }>("select to_regnamespace('content_mutation_receipts') is not null present")).rows[0]?.present !== true) throw unavailable();
    const ledger = (await tx.query<{ version: number; checksum: string }>("select version,checksum from content_mutation_receipts.schema_version")).rows;
    const version = ledger[0]?.version;
    if (ledger.length !== 1 || (version !== 1 && version !== 2 && version !== 3) || ledger[0]?.checksum !== (version === 1 ? contentMutationReceiptV1Checksum : version === 2 ? contentMutationReceiptChecksum : isolatedReceiptChecksum)) throw unavailable();
    const ledgerFields = (await tx.query<{ name: string; type: string; required: boolean; initial: string | null }>(`select a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) initial
      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid='content_mutation_receipts.schema_version'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`)).rows;
    if (JSON.stringify(ledgerFields.map(field => [field.name, field.type, field.required, field.initial]))
      !== JSON.stringify([["version", "integer", true, null], ["checksum", "text", true, null]])) throw unavailable();
    const ledgerConstraints = (await tx.query<{ name: string; definition: string; validated: boolean; deferred: boolean }>(`select conname name,pg_get_constraintdef(oid) definition,convalidated validated,condeferrable deferred
      from pg_constraint where conrelid='content_mutation_receipts.schema_version'::regclass`)).rows;
    const expectedLedger: Readonly<Record<string, string>> = { schema_version_pkey: "PRIMARY KEY (version)", schema_version_version_check: `CHECK ((version = ${version}))` };
    if (ledgerConstraints.length !== 2 || ledgerConstraints.some(row => !row.validated || row.deferred || expectedLedger[row.name] !== row.definition)) throw unavailable();
    const fields = (await tx.query<{ name: string; type: string; required: boolean; initial: string | null }>(`select a.attname name,format_type(a.atttypid,a.atttypmod) type,a.attnotnull required,pg_get_expr(d.adbin,d.adrelid) initial
      from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
      where a.attrelid='content_mutation_receipts.receipts'::regclass and a.attnum>0 and not a.attisdropped order by a.attnum`)).rows;
    if (JSON.stringify(fields.map(field => [field.name, field.type, field.required, field.initial])) !== JSON.stringify(columns)) throw unavailable();
    const constraints = (await tx.query<{ name: string; definition: string; validated: boolean; deferred: boolean }>(`select conname name,pg_get_constraintdef(oid) definition,convalidated validated,condeferrable deferred
      from pg_constraint where conrelid='content_mutation_receipts.receipts'::regclass`)).rows;
    const expected = { ...checks, ...keys };
    if (constraints.length !== Object.keys(expected).length || constraints.some(row => !row.validated || row.deferred || expected[row.name] !== row.definition)) throw unavailable();
    const guards = (await tx.query<{ name: string; type: number; enabled: string; columns: string; when: unknown; function: string }>(`select tgname name,tgtype type,tgenabled enabled,tgattr::text columns,tgqual::text "when",tgfoid::regprocedure::text function
      from pg_trigger where tgrelid='content_mutation_receipts.receipts'::regclass and not tgisinternal`)).rows;
    if (guards.length !== 1 || guards[0]?.name !== "receipt_guard" || guards[0].type !== 31 || guards[0].enabled !== "O"
      || guards[0].columns !== "" || guards[0].when !== null || guards[0].function !== "content_mutation_receipts.guard_receipt()") throw unavailable();
    const functions = (await tx.query<{ body: string; language: string; definer: boolean; volatility: string; config: unknown; returns: string; safe_owner: boolean }>(`select p.prosrc body,l.lanname language,p.prosecdef definer,p.provolatile volatility,p.proconfig config,p.prorettype::regtype::text returns,
      (p.proowner=(select relowner from pg_class where oid='content_mutation_receipts.receipts'::regclass)
       and p.proowner=(select relowner from pg_class where oid='content_mutation_receipts.schema_version'::regclass)
       and p.proowner=(select nspowner from pg_namespace where oid='content_mutation_receipts'::regnamespace)
       and not exists(select 1 from pg_class c where c.oid in('public.profiles'::regclass,'public.creation_projects'::regclass,'public.content_creation_events'::regclass,'public.content_publication_events'::regclass)
        and not(r.rolsuper or r.rolbypassrls or c.relowner=p.proowner and not c.relforcerowsecurity))) safe_owner
      from pg_proc p join pg_language l on l.oid=p.prolang join pg_roles r on r.oid=p.proowner
      where p.pronamespace='content_mutation_receipts'::regnamespace`)).rows;
    if (functions.length !== 1 || functions[0]?.body !== receiptGuardBody(version) || functions[0].language !== "plpgsql" || !functions[0].definer
      || functions[0].volatility !== "v" || functions[0].returns !== "trigger" || !functions[0].safe_owner
      || JSON.stringify(functions[0].config) !== JSON.stringify(["search_path=pg_catalog, public", "row_security=off"])) throw unavailable();
    const policies = (await tx.query<{ name: string; command: string; permissive: boolean; roles: string; expression: string; check: string | null }>(`select polname name,polcmd command,polpermissive permissive,polroles::text roles,
      pg_get_expr(polqual,polrelid) expression,pg_get_expr(polwithcheck,polrelid) "check" from pg_policy where polrelid='content_mutation_receipts.receipts'::regclass`)).rows;
    if (policies.length !== 1 || policies[0]?.name !== "receipt_owner" || policies[0].command !== "*" || !policies[0].permissive
      || policies[0].roles !== "{0}" || policies[0].check !== null
      || policies[0].expression !== "(owner_id = (NULLIF(current_setting('app.account_id'::text, true), ''::text))::uuid)") throw unavailable();
    const structure = (await tx.query<{ valid: boolean }>(`select
      (select count(*)=2 from pg_class where relnamespace='content_mutation_receipts'::regnamespace and relkind in('r','p','v','m','S','f'))
      and (select relkind='r' and not relrowsecurity and not relhasrules from pg_class where oid='content_mutation_receipts.schema_version'::regclass)
      and (select relkind='r' and relrowsecurity and not relforcerowsecurity and not relhasrules from pg_class where oid='content_mutation_receipts.receipts'::regclass)
      and not exists(select 1 from pg_trigger where tgrelid='content_mutation_receipts.schema_version'::regclass and not tgisinternal)
      and (select count(*)=3 from pg_index where indrelid='content_mutation_receipts.receipts'::regclass)
      and (select count(*)=1 from pg_index where indrelid='content_mutation_receipts.schema_version'::regclass)
      and not exists(select 1 from pg_index i where i.indrelid in('content_mutation_receipts.receipts'::regclass,'content_mutation_receipts.schema_version'::regclass)
       and (not i.indisvalid or not i.indisready or not i.indislive or not i.indisunique or i.indpred is not null or i.indexprs is not null
        or not exists(select 1 from pg_constraint c where c.conindid=i.indexrelid and c.contype in('p','u')))) valid`)).rows[0];
    if (structure?.valid !== true) throw unavailable();
    // A separate runtime role may be explicitly granted only the operations this
    // repository needs. The installer does not invent roles or grant privileges.
    const security = (await tx.query<{ valid: boolean }>(`select
      not exists(select 1 from pg_class c cross join lateral aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
        where c.relnamespace='content_mutation_receipts'::regnamespace and
         (a.grantee=0 or a.grantee<>c.relowner and (a.is_grantable or
          case c.relname when 'receipts' then a.privilege_type not in('SELECT','INSERT') else a.privilege_type<>'SELECT' end)))
      and not exists(select 1 from pg_attribute col join pg_class c on c.oid=col.attrelid
        cross join lateral aclexplode(col.attacl) a
        where c.relnamespace='content_mutation_receipts'::regnamespace and col.attnum>0 and not col.attisdropped and
         (a.grantee=0 or a.grantee<>c.relowner and (a.is_grantable or
          case c.relname when 'receipts' then a.privilege_type not in('SELECT','INSERT') else a.privilege_type<>'SELECT' end)))
      and not exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        where p.pronamespace='content_mutation_receipts'::regnamespace and a.grantee<>p.proowner)
      and not exists(select 1 from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a
        where n.oid='content_mutation_receipts'::regnamespace and
         (a.grantee=0 or a.grantee<>n.nspowner and (a.is_grantable or a.privilege_type<>'USAGE'))) valid`)).rows[0];
    if (security?.valid !== true) throw unavailable();
    return version;
  } catch { throw unavailable(); }
}

/** Verify before removing the external login identity. Legacy databases without the optional
 * receipt overlay have no receipt snapshots. With an overlay, a verified v2 is mandatory.
 */
export async function assertContentReceiptErasureReady(tx: QueryExecutor): Promise<void> {
  const state = (await tx.query<{ present: boolean; restricted: boolean }>(`select
    to_regnamespace('content_mutation_receipts') is not null present,
    row_security_active('public.account_deletion_requests') restricted`)).rows[0];
  if (state?.present === false) return;
  if (!state || state.restricted || await verifiedVersion(tx) < 2) throw Error("ACCOUNT_DELETION_RECEIPT_COVERAGE_REQUIRED");
}

/** Explicit operator only. Does not append to the shared migration ledger. */
export async function installContentMutationReceiptSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_632]);
    if ((await tx.query<{ present: boolean }>("select to_regnamespace('content_mutation_receipts') is not null present")).rows[0]?.present === true) {
      if (await verifiedVersion(tx) >= 2) return;
      // Never replace an unknown guard. Keep existing data and application grants during the upgrade.
      await tx.query(`create or replace function content_mutation_receipts.guard_receipt() returns trigger language plpgsql security definer
        set search_path=pg_catalog,public set row_security=off as $$${receiptGuardBody(2)}$$`);
      await tx.query("alter table content_mutation_receipts.schema_version drop constraint schema_version_version_check");
      await tx.query("update content_mutation_receipts.schema_version set version=2,checksum=$1 where version=1", [contentMutationReceiptChecksum]);
      await tx.query("alter table content_mutation_receipts.schema_version add constraint schema_version_version_check check(version=2)");
      await verifiedVersion(tx);
      return;
    }
    await tx.query("lock table public.profiles,public.creation_projects,public.content_creation_events,public.content_publication_events in share row exclusive mode");
    await tx.query(contentMutationReceiptSql);
    await tx.query("insert into content_mutation_receipts.schema_version(version,checksum) values(2,$1)", [contentMutationReceiptChecksum]);
    await verifyContentMutationReceiptSchema(tx);
  });
}

/** Explicit isolated-worker install/rollback only. Ordinary V1→V2 installation never selects V3. */
export async function selectIsolatedReceiptGuard(tx: QueryExecutor, enabled: boolean): Promise<void> {
  const target = enabled ? 3 : 2;
  await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_632]);
  const current = await verifiedVersion(tx);
  if (current === target) return;
  if (current === 1) throw Error("ACCOUNT_DELETION_RECEIPT_V2_INSTALL_REQUIRED");
  await replaceVerifiedGuard(tx, current, target);
}

async function replaceVerifiedGuard(tx: QueryExecutor, current: ReceiptVersion, target: ReceiptVersion) {
  await tx.query(`create or replace function content_mutation_receipts.guard_receipt() returns trigger language plpgsql security definer
    set search_path=pg_catalog,public set row_security=off as $guard$${receiptGuardBody(target)}$guard$`);
  await tx.query("alter table content_mutation_receipts.schema_version drop constraint schema_version_version_check");
  await tx.query("update content_mutation_receipts.schema_version set version=$1,checksum=$2 where version=$3",
    [target, target === 1 ? contentMutationReceiptV1Checksum : target === 2 ? contentMutationReceiptChecksum : isolatedReceiptChecksum, current]);
  await tx.query(`alter table content_mutation_receipts.schema_version add constraint schema_version_version_check check(version=${target})`);
  await verifiedVersion(tx);
}

/** Restore the verified V1 guard for the previous API in a stopped-write window. */
export async function restoreLegacyReceiptGuard(database: Database, expectedDatabase: string): Promise<void> {
  await database.run(async tx => {
    if ((await tx.query<{ name: string }>("select current_database() name")).rows[0]?.name !== expectedDatabase) {
      throw Error("ACCOUNT_DELETION_WRONG_DATABASE");
    }
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=pg_catalog,public,pg_temp");
    await tx.query("select pg_advisory_xact_lock(hashtextextended('account_deletion_runtime.install',0))");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_632]);
    if ((await tx.query<{ installed: boolean }>("select to_regnamespace('account_deletion_runtime') is not null installed")).rows[0]?.installed) {
      throw Error("ACCOUNT_DELETION_REMOVE_RUNTIME_FIRST");
    }
    await tx.query(`lock table public.account_deletion_requests,public.profiles,public.creation_projects,
      public.content_creation_events,public.content_publication_events,content_mutation_receipts.receipts,content_mutation_receipts.schema_version in access exclusive mode`);
    const current=await verifiedVersion(tx);
    if (current === 1) return;
    if (current !== 2 || (await tx.query("select 1 from public.account_deletion_requests where status='executing' limit 1")).rows.length) {
      throw Error("ACCOUNT_DELETION_ROLLBACK_NOT_QUIESCENT");
    }
    await replaceVerifiedGuard(tx, current, 1);
  });
}
