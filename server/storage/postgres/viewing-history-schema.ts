import type { Database } from "../../core/database.ts";

/** Approved UI item C (2026-10-20). A side table like the recommendation schema: installed by an explicit
 * operator task, verified at startup when VIEWING_HISTORY_ENABLED=true, never part of the migration ledger,
 * so an older API ignores it and rollback is a plain service switch. One row per viewed resource. */
export const VIEWING_HISTORY_RETENTION_DAYS = 90;
export const VIEWING_HISTORY_MAX_ROWS = 200;
export const viewingHistorySchema = `
create table if not exists public.viewing_history (
 user_id uuid not null references public.profiles(id) on delete cascade,
 resource_type text not null check(resource_type in ('product','content')),
 resource_id uuid not null,
 viewed_at timestamptz not null default now(),
 primary key(user_id,resource_type,resource_id)
);
create index if not exists viewing_history_recent on public.viewing_history(user_id,viewed_at desc,resource_type desc,resource_id desc);
create index if not exists viewing_history_expiry on public.viewing_history(viewed_at);
alter table public.viewing_history enable row level security;
revoke all on public.viewing_history from public;
`;

export async function installViewingHistorySchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('viewing-history-schema-v1',0))");
    await tx.query(viewingHistorySchema);
  });
}

const EXPECTED_COLUMNS = "resource_id:uuid:NO,resource_type:text:NO,user_id:uuid:NO,viewed_at:timestamp with time zone:NO";

export async function verifyViewingHistorySchema(database: Database): Promise<void> {
  const fail = (detail: string) => Object.assign(new Error(`Viewing history schema mismatch: ${detail}`), { code: "VIEWING_HISTORY_SCHEMA_UNSAFE" });
  const columns = (await database.query<{ columns: string | null }>(`select string_agg(column_name||':'||data_type||':'||is_nullable,',' order by column_name) columns
    from information_schema.columns where table_schema='public' and table_name='viewing_history'`)).rows[0]?.columns;
  if (columns !== EXPECTED_COLUMNS) throw fail("columns");
  const security = (await database.query<{ rls: boolean }>("select relrowsecurity rls from pg_class where oid='public.viewing_history'::regclass")).rows[0];
  if (security?.rls !== true) throw fail("row level security");
  const indexes = (await database.query<{ count: string }>(`select count(*)::text count from pg_index index join pg_class class on class.oid=index.indexrelid
    where index.indrelid='public.viewing_history'::regclass and index.indisvalid and class.relname in ('viewing_history_pkey','viewing_history_recent','viewing_history_expiry')`)).rows[0];
  if (indexes?.count !== "3") throw fail("indexes");
  if (process.env.WEB_CONSUMER_IDENTITY_SYNC === "restricted-v1") {
    const result = await database.query<{ enabled: boolean }>(`select row_security_active('public.viewing_history')
      and current_user=session_user
      and has_table_privilege(current_user,'public.viewing_history','DELETE')
      and has_column_privilege(current_user,'public.viewing_history','viewed_at','UPDATE')
      and has_column_privilege(current_user,'public.viewing_history','resource_id','INSERT')
      and has_table_privilege(current_user,'ido_consumer_writes.linkable_product_ids','SELECT')
      and has_function_privilege(current_user,'public.read_visible_creations(uuid,timestamptz,uuid,boolean,integer)','EXECUTE')
      and (select count(*)=2 from pg_policy where polrelid='public.viewing_history'::regclass
          and polname in ('ido_history_viewer','ido_history_viewer_boundary') and polroles=array[current_user::regrole::oid]
          and obj_description(oid,'pg_policy')='ido-viewing-history-v1:'||current_user::text) enabled`);
    if (!result.rows[0]?.enabled) throw fail("restricted viewer grants or source filters");
  }
}

/** Daily retention: rows older than the retention window. The per-user cap is enforced on every write. */
export async function pruneViewingHistory(database: Database): Promise<number> {
  const result = await database.query(`delete from public.viewing_history where viewed_at < now()-make_interval(days=>$1)`, [VIEWING_HISTORY_RETENTION_DAYS]);
  return result.rowCount ?? 0;
}
