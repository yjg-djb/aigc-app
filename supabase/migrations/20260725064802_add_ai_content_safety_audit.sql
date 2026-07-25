-- Server-only, privacy-minimized audit trail for deterministic AI safety checks.
-- The filename matches the remote migration version to prevent schema drift.
create table if not exists public.ai_content_safety_events (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null,
  user_id uuid references public.profiles(id) on delete set null,
  request_type text not null
    check (request_type ~ '^[a-z][a-z0-9_]{0,63}$'),
  stage text not null
    check (stage in ('intent', 'preflight', 'retry', 'worker')),
  decision text not null
    check (decision in ('allow', 'review', 'block')),
  enforcement_mode text not null
    check (enforcement_mode in ('enforce', 'monitor')),
  policy_version text not null,
  categories text[] not null default '{}'::text[],
  rule_ids text[] not null default '{}'::text[],
  input_fingerprint text not null
    check (input_fingerprint ~ '^[a-f0-9]{64}$'),
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  created_at timestamptz not null default now()
);

create index if not exists ai_content_safety_events_user_created_idx
  on public.ai_content_safety_events(user_id, created_at desc);

create index if not exists ai_content_safety_events_request_idx
  on public.ai_content_safety_events(request_id, created_at desc);

create index if not exists ai_content_safety_events_review_queue_idx
  on public.ai_content_safety_events(created_at)
  where decision in ('review', 'block');

alter table public.ai_content_safety_events enable row level security;

revoke all on public.ai_content_safety_events from public, anon, authenticated;
grant all privileges on public.ai_content_safety_events to service_role;

comment on table public.ai_content_safety_events is
  'Server-only AI request safety decisions. Stores fingerprints and rule hits, never raw prompts or image bytes.';
