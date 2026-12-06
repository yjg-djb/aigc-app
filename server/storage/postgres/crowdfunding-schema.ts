import type { Database } from "../../core/database.ts";

/** Crowdfunding phase 1 and the platform community settings (user-approved 2026-11-04). Side tables like viewing history:
 * installed by an explicit operator task, verified at startup when CROWDFUNDING_ENABLED=true, never part of the migration
 * ledger, so an older API ignores them and rollback is a plain service switch. No payment or order data lives here. */
export const crowdfundingSchema = `
create table if not exists public.community_settings (
 id smallint primary key check(id=1),
 settings jsonb not null,
 version integer not null check(version>0),
 updated_by uuid references public.profiles(id) on delete set null,
 updated_at timestamptz not null default now()
);
create table if not exists public.community_settings_events (
 id uuid primary key default gen_random_uuid(),
 version integer not null,
 settings jsonb not null,
 reason text not null check(char_length(reason) between 2 and 200),
 actor_id uuid references public.profiles(id) on delete set null,
 created_at timestamptz not null default now()
);
create table if not exists public.crowdfunding_campaigns (
 id uuid primary key default gen_random_uuid(),
 store_id uuid not null references public.stores(id) on delete cascade,
 origin text not null default 'store' check(origin in ('store','proposal')),
 proposal_id uuid,
 create_key uuid not null,
 title text not null check(char_length(title) between 2 and 40),
 description text not null check(char_length(description) between 10 and 2000),
 category text not null,
 cover_url text,
 image_urls jsonb not null default '[]'::jsonb check(jsonb_typeof(image_urls)='array'),
 target_quantity integer not null check(target_quantity>0),
 price_min numeric(12,2) not null check(price_min>0),
 price_max numeric(12,2) not null check(price_max>=price_min),
 currency text not null default 'CNY',
 duration_days integer not null check(duration_days>0),
 ship_days integer not null check(ship_days>0),
 per_user_limit integer not null check(per_user_limit>0),
 options jsonb not null default '[]'::jsonb check(jsonb_typeof(options)='array'),
 rules jsonb,
 status text not null check(status in ('draft','reviewing','rejected','live','succeeded','failed','priced','cancelled')),
 review_note text,
 reviewed_by uuid references public.profiles(id) on delete set null,
 reviewed_at timestamptz,
 starts_at timestamptz,
 ends_at timestamptz,
 pricing_deadline timestamptz,
 product_id uuid references public.products(id) on delete set null,
 final_price numeric(12,2),
 priority_until timestamptz,
 reserved_quantity integer not null default 0 check(reserved_quantity>=0),
 version integer not null default 1 check(version>0),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(store_id,create_key),
 check(status not in ('live','succeeded','failed','priced') or (starts_at is not null and ends_at is not null and rules is not null)),
 check(status<>'priced' or (product_id is not null and final_price is not null and final_price<=price_max))
);
create index if not exists crowdfunding_campaigns_public on public.crowdfunding_campaigns(status,starts_at desc,id desc);
create index if not exists crowdfunding_campaigns_due on public.crowdfunding_campaigns(status,ends_at);
create index if not exists crowdfunding_campaigns_store on public.crowdfunding_campaigns(store_id,created_at desc);
create table if not exists public.crowdfunding_reservations (
 campaign_id uuid not null references public.crowdfunding_campaigns(id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 selection jsonb not null default '{}'::jsonb check(jsonb_typeof(selection)='object'),
 quantity integer not null check(quantity between 1 and 100),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 primary key(campaign_id,user_id)
);
create index if not exists crowdfunding_reservations_user on public.crowdfunding_reservations(user_id,updated_at desc);
create table if not exists public.crowdfunding_events (
 id uuid primary key default gen_random_uuid(),
 campaign_id uuid not null references public.crowdfunding_campaigns(id) on delete cascade,
 actor_id uuid references public.profiles(id) on delete set null,
 actor_role text not null check(actor_role in ('store','platform','system')),
 action text not null,
 from_status text,
 to_status text not null,
 note text,
 created_at timestamptz not null default now()
);
create index if not exists crowdfunding_events_campaign on public.crowdfunding_events(campaign_id,created_at desc);
alter table public.community_settings enable row level security;
alter table public.community_settings_events enable row level security;
alter table public.crowdfunding_campaigns enable row level security;
alter table public.crowdfunding_reservations enable row level security;
alter table public.crowdfunding_events enable row level security;
revoke all on public.community_settings, public.community_settings_events, public.crowdfunding_campaigns, public.crowdfunding_reservations, public.crowdfunding_events from public;
`;

export async function installCrowdfundingSchema(database: Database): Promise<void> {
  await database.run(async tx => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('crowdfunding-schema-v1',0))");
    await tx.query(crowdfundingSchema);
  });
}

const TABLES = ["community_settings", "community_settings_events", "crowdfunding_campaigns", "crowdfunding_events", "crowdfunding_reservations"] as const;
const COLUMN_COUNTS: Readonly<Record<(typeof TABLES)[number], number>> = {
  community_settings: 5, community_settings_events: 6, crowdfunding_campaigns: 33, crowdfunding_events: 9, crowdfunding_reservations: 6,
};
const INDEXES = ["crowdfunding_campaigns_public", "crowdfunding_campaigns_due", "crowdfunding_campaigns_store", "crowdfunding_reservations_user", "crowdfunding_events_campaign"];

/** Fail closed at startup: every table, its column count, row level security and the lookup indexes must be present. */
export async function verifyCrowdfundingSchema(database: Database): Promise<void> {
  const fail = (detail: string) => Object.assign(new Error(`Crowdfunding schema mismatch: ${detail}`), { code: "CROWDFUNDING_SCHEMA_UNSAFE" });
  const tables = (await database.query<{ name: string; columns: string; rls: boolean }>(`select class.relname name,
      (select count(*)::text from pg_catalog.pg_attribute a where a.attrelid=class.oid and a.attnum>0 and not a.attisdropped) columns,
      class.relrowsecurity rls
    from pg_class class join pg_namespace namespace on namespace.oid=class.relnamespace
    where namespace.nspname='public' and class.relkind='r' and class.relname=any($1::text[])`, [[...TABLES]])).rows;
  for (const table of TABLES) {
    const found = tables.find(row => row.name === table);
    if (!found) throw fail(`missing ${table}`);
    if (Number(found.columns) !== COLUMN_COUNTS[table]) throw fail(`columns ${table}`);
    if (found.rls !== true) throw fail(`row level security ${table}`);
  }
  const indexes = (await database.query<{ count: string }>(`select count(*)::text count from pg_class class join pg_index index on index.indexrelid=class.oid
    where class.relname=any($1::text[]) and index.indisvalid`, [INDEXES])).rows[0];
  if (indexes?.count !== String(INDEXES.length)) throw fail("indexes");
  if(process.env.WEB_CONSUMER_IDENTITY_SYNC==="restricted-v1"){
    const row=(await database.query<{ready:boolean}>(`select row_security_active('public.crowdfunding_reservations')
      and has_table_privilege(current_user,'ido_crowdfunding_consumer.cards','SELECT')
      and has_table_privilege(current_user,'ido_crowdfunding_consumer.own_reservations','SELECT')
      and has_function_privilege(current_user,'ido_crowdfunding_consumer.reserve(uuid,boolean,integer,jsonb)','EXECUTE')
      and has_function_privilege(current_user,'ido_crowdfunding_consumer.creator_badge(uuid)','EXECUTE')
      and has_function_privilege(current_user,'ido_crowdfunding_consumer.creator_page(uuid,text,timestamptz,uuid,integer,text,text,integer)','EXECUTE')
      and not has_any_column_privilege(current_user,'public.crowdfunding_reservations','SELECT,INSERT,UPDATE')
      and not has_any_column_privilege(current_user,'public.crowdfunding_campaigns','INSERT,UPDATE')
      and not has_table_privilege(current_user,'public.crowdfunding_reservations','DELETE,TRUNCATE') ready`)).rows[0];
    if(!row?.ready)throw fail("consumer crowdfunding projections or role privileges");
  }
}
