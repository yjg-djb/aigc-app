BEGIN;
SET LOCAL search_path=public;
SET LOCAL statement_timeout='45s';
SET LOCAL lock_timeout='3s';
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' THEN RAISE EXCEPTION 'VIEWING_HISTORY_DATABASE_MISMATCH'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('viewing-history-schema-v1',0));
 IF EXISTS(SELECT 1 FROM pg_class WHERE relnamespace='public'::regnamespace AND relname='viewing_history') THEN RAISE EXCEPTION 'VIEWING_HISTORY_ALREADY_PRESENT'; END IF;
END$$;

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
SELECT 'viewing-history-installed';
COMMIT;
