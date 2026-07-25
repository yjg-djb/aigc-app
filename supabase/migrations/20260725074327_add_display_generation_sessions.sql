-- Keep virtual try-on and three-view generation recoverable without storing
-- uploaded photos, prompts, or signed URLs in browser storage.
create table if not exists public.display_generation_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  work_key text not null check (
    char_length(work_key) between 1 and 128
  ),
  title text not null check (
    char_length(title) between 1 and 200
  ),
  product_type text not null check (
    char_length(product_type) between 1 and 100
  ),
  subject_kind text not null check (
    subject_kind in ('person', 'vehicle', 'device', 'sport', 'scene')
  ),
  scene_preset text not null default '',
  status text not null default 'active' check (
    status in ('active', 'completed', 'partial', 'failed', 'cancelled')
  ),
  generation_ids jsonb not null default '{}'::jsonb check (
    jsonb_typeof(generation_ids) = 'object'
    and generation_ids - array['front', 'side', 'back'] = '{}'::jsonb
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  expires_at timestamptz not null default (now() + interval '7 days'),
  check (expires_at > created_at)
);

create index if not exists display_generation_sessions_user_work_idx
  on public.display_generation_sessions(user_id, work_key, created_at desc);

create index if not exists display_generation_sessions_active_expiry_idx
  on public.display_generation_sessions(expires_at)
  where status = 'active';

alter table public.display_generation_sessions enable row level security;

revoke all on public.display_generation_sessions
  from public, anon, authenticated;
grant all privileges on public.display_generation_sessions to service_role;

create or replace function public.reserve_display_generation_angle(
  p_session_id uuid,
  p_user_id uuid,
  p_angle text,
  p_generation_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing uuid;
begin
  if p_session_id is null
    or p_user_id is null
    or p_generation_id is null
    or p_angle not in ('front', 'side', 'back')
  then
    raise exception using
      errcode = '22023',
      message = 'DISPLAY_GENERATION_INVALID_RESERVATION';
  end if;

  select nullif(session.generation_ids ->> p_angle, '')::uuid
  into v_existing
  from public.display_generation_sessions session
  where session.id = p_session_id
    and session.user_id = p_user_id
    and session.expires_at > pg_catalog.now()
  for update;

  if not found then
    raise exception using
      errcode = 'P0002',
      message = 'DISPLAY_GENERATION_SESSION_NOT_FOUND';
  end if;

  if v_existing is not null then
    return v_existing;
  end if;

  update public.display_generation_sessions
  set generation_ids = pg_catalog.jsonb_set(
        generation_ids,
        array[p_angle],
        pg_catalog.to_jsonb(p_generation_id::text),
        true
      ),
      status = 'active',
      completed_at = null,
      updated_at = pg_catalog.now()
  where id = p_session_id
    and user_id = p_user_id;

  return p_generation_id;
end;
$$;

create or replace function public.release_display_generation_angle(
  p_session_id uuid,
  p_user_id uuid,
  p_angle text,
  p_generation_id uuid
)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  with released as (
    update public.display_generation_sessions
    set generation_ids = generation_ids - p_angle,
        updated_at = pg_catalog.now()
    where id = p_session_id
      and user_id = p_user_id
      and generation_ids ->> p_angle = p_generation_id::text
    returning id
  )
  select exists(select 1 from released);
$$;

revoke all on function public.reserve_display_generation_angle(
  uuid,
  uuid,
  text,
  uuid
) from public, anon, authenticated;
revoke all on function public.release_display_generation_angle(
  uuid,
  uuid,
  text,
  uuid
) from public, anon, authenticated;
grant execute on function public.reserve_display_generation_angle(
  uuid,
  uuid,
  text,
  uuid
) to service_role;
grant execute on function public.release_display_generation_angle(
  uuid,
  uuid,
  text,
  uuid
) to service_role;
