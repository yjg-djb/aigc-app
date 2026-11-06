BEGIN;
SET LOCAL search_path=public;
SET LOCAL statement_timeout='45s';
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'CROWDFUNDING_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('crowdfunding-schema-v1',0));
 IF EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relname IN('community_settings','community_settings_events','crowdfunding_campaigns','crowdfunding_events','crowdfunding_reservations')) THEN RAISE EXCEPTION 'CROWDFUNDING_ALREADY_PRESENT'; END IF;
END$$;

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
SELECT 'crowdfunding-installed';
COMMIT;
