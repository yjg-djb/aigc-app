import { createHash } from "node:crypto";
import type { Database, QueryExecutor } from "../../core/database.ts";
import { designerOrderIntentsMigrations } from "../../candidates/designer-order-intents-migrations.ts";
import { privateResultError } from "../../context/ai-private-result.ts";

// Finite ISO sentinel for the existing client contract. It denotes explicit
// until-owner-revokes preservation, NOT a media grant or signed URL lifetime.
export const SAVED_WORK_EXPIRY = "9999-12-31T23:59:59.999Z";
export const savedWorkRetentionSql = `
create schema saved_work;
create table saved_work.schema_version(version integer primary key check(version=1),checksum text not null);
create table saved_work.assets(
 generation_id uuid primary key references public.ai_private_results(generation_id) on delete restrict,
 user_id uuid not null references public.profiles(id) on delete restrict,
 confirmation_id uuid not null references public.ai_design_confirmations(id) on delete restrict,
 object_key text not null, storage_identity text not null, sha256 text not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table saved_work.assets enable row level security;
create policy saved_work_owner on saved_work.assets using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
create function saved_work.retained(id uuid) returns boolean language sql stable as $$
 select exists(select 1 from saved_work.assets s
 join public.ai_private_results r on r.generation_id=s.generation_id and r.user_id=s.user_id
 where s.generation_id=id and r.state='active' and r.object_key=s.object_key
 and r.storage_identity=s.storage_identity and r.sha256=s.sha256)
$$;
create function saved_work.guard_asset() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'SAVED_WORK_EVIDENCE_IMMUTABLE'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||NEW.generation_id::text,0));
 if not exists(select 1 from public.ai_private_results r
  join public.ai_generation_jobs j on j.id=r.generation_id and j.user_id=r.user_id
  join public.ai_agent_app_tasks a on a.generation_id=j.id and a.user_id=j.user_id and a.agent='creative'
  join public.profiles p on p.id=r.user_id and p.account_status='active'
  join public.ai_design_confirmations c on c.generation_id=r.generation_id and c.user_id=r.user_id
  join public.ai_confirmed_design_sources d on d.generation_id=r.generation_id and d.user_id=r.user_id
  where c.id=NEW.confirmation_id and r.generation_id=NEW.generation_id and r.user_id=NEW.user_id
   and r.state='active' and r.expires_at>clock_timestamp() and j.status='completed'
   and r.object_key=NEW.object_key and r.storage_identity=NEW.storage_identity and r.sha256=NEW.sha256
   and r.sha256=d.asset_sha256 and j.storage_path=r.object_key
   and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
   and not exists(select 1 from public.ai_private_cleanup_jobs x where x.generation_id=r.generation_id)
 ) then raise exception 'SAVED_WORK_SOURCE_UNAVAILABLE'; end if;
 NEW.created_at=clock_timestamp();
 return NEW;
end $$;
create trigger saved_work_asset_guard before insert or update or delete on saved_work.assets
 for each row execute function saved_work.guard_asset();
create function saved_work.preserve(owner_id uuid,result_id uuid,confirmation uuid) returns void language plpgsql as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||result_id::text,0));
 if not exists(select 1 from saved_work.assets where generation_id=result_id and user_id=owner_id) then
  insert into saved_work.assets(generation_id,user_id,confirmation_id,object_key,storage_identity,sha256)
  select r.generation_id,r.user_id,confirmation,r.object_key,r.storage_identity,r.sha256
  from public.ai_private_results r where r.generation_id=result_id and r.user_id=owner_id;
  if not found then raise exception 'SAVED_WORK_SOURCE_UNAVAILABLE'; end if;
 end if;
end $$;
create function saved_work.preserve_confirmation() returns trigger language plpgsql as $$
begin
 perform saved_work.preserve(NEW.user_id,NEW.generation_id,NEW.id);
 return NEW;
end $$;
create trigger saved_work_confirmation after insert on public.ai_design_confirmations
 for each row execute function saved_work.preserve_confirmation();
create view saved_work.private_results with (security_invoker=true) as
 select r.generation_id,r.user_id,r.state,r.object_key,r.sha256,r.byte_length,r.content_type,
  case when saved_work.retained(r.generation_id) then timestamptz '9999-12-31 23:59:59.999+00'
    else r.expires_at end expires_at,r.created_at,r.revoked_at,r.storage_identity
 from public.ai_private_results r;
-- Retain every existing check; substitute only the saved-source read authority.
do $$ declare n text; definition text; needle text:='join ai_private_results r'; begin
 foreach n in array array['guard_design_confirmation()','guard_display_agent_submission()','try_on_item_authorized(ai_try_on_items)'] loop
  definition:=pg_get_functiondef(n::regprocedure);
  if length(lower(definition))-length(replace(lower(definition),needle,''))<>length(needle)
   then raise exception 'SAVED_WORK_GUARD_BASELINE_REQUIRED'; end if;
  execute regexp_replace(definition,needle,'join saved_work.private_results r','i');
 end loop;
end $$;
-- Preserve the current cleanup definition; an explicit delete/revoke wins over a pin.
do $$ declare definition text; begin
 definition:=pg_get_viewdef('public.ai_private_cleanup_sources'::regclass,true);
 execute 'create view saved_work.expiring_cleanup_sources as '||definition;
 execute 'create or replace view public.ai_private_cleanup_sources as select s.* from saved_work.expiring_cleanup_sources s where not saved_work.retained(s.generation_id)';
 definition:=pg_get_viewdef('public.ai_agent_media_sources'::regclass,true);
 if position('ai_private_results r' in definition)=0 then raise exception 'SAVED_WORK_MEDIA_BASELINE_REQUIRED'; end if;
 execute 'create or replace view public.ai_agent_media_sources as '||replace(definition,'ai_private_results r','saved_work.private_results r');
end $$;
`;

export const savedWorkRetentionChecksum = createHash("sha256").update(savedWorkRetentionSql).digest("hex");
export async function savedWorkReadTable(tx: QueryExecutor): Promise<"ai_private_results" | "saved_work.private_results"> {
  const present = (await tx.query<{ present: boolean }>("select to_regnamespace('saved_work') is not null present")).rows[0]?.present;
  // Explicit opt-in operator: legacy deployments retain their existing policy.
  // A partial/wrong schema throws; there is no fallback after a read failure.
  if (!present) return "ai_private_results";
  const rows = (await tx.query<{ version: number; checksum: string }>("select version,checksum from saved_work.schema_version")).rows;
  if (rows.length !== 1 || rows[0]?.version !== 1 || rows[0].checksum !== savedWorkRetentionChecksum)
    throw privateResultError("SAVED_WORK_SCHEMA_REQUIRED", 503);
  return "saved_work.private_results";
}

/** Explicit operator only. No startup DDL, historical backfill or expired resurrection. */
export async function installSavedWorkRetentionSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("set local lock_timeout='5s'; set local statement_timeout='30s'; set local search_path=public,pg_catalog");
    await tx.query("select pg_advisory_xact_lock($1)", [1_908_202_608]);
    const rows = (await tx.query<{ id: string; checksum: string }>("select id,checksum from app_schema_migrations")).rows;
    const installed = new Map(rows.map(row => [row.id, row.checksum]));
    if (installed.size !== designerOrderIntentsMigrations.length
      || designerOrderIntentsMigrations.some(migration => installed.get(migration.id) !== migration.checksum))
      throw Error("SAVED_WORK_BASELINE_REQUIRED");
    if ((await savedWorkReadTable(tx)) === "saved_work.private_results") return;
    await tx.query(savedWorkRetentionSql);
    await tx.query("insert into saved_work.schema_version values(1,$1)", [savedWorkRetentionChecksum]);
    await savedWorkReadTable(tx);
  });
}
