-- Account profile and privacy are server-owned. Browser clients may upload an
-- avatar only into their own folder; all account mutations, exports, deletion
-- scheduling, worker claims, and audit events stay behind the trusted API.

create schema if not exists private;

alter table public.profiles
  add column if not exists avatar_object_path text,
  add column if not exists profile_version bigint not null default 1,
  add column if not exists account_status text not null default 'active';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_display_name_length_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_display_name_length_check
      check (char_length(btrim(display_name)) between 1 and 40) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_bio_length_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_bio_length_check
      check (bio is null or char_length(btrim(bio)) <= 160) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_avatar_url_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_avatar_url_check
      check (
        avatar_url is null
        or (
          char_length(avatar_url) <= 2048
          and (avatar_url like 'https://%' or avatar_url like '/%')
        )
      ) not valid;
  end if;
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_account_status_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_account_status_check
      check (account_status in ('active','deletion_scheduled','deletion_executing','deleted'));
  end if;
end
$$;

revoke insert, update, delete on table public.profiles from authenticated;
grant select on table public.profiles to authenticated;

create table if not exists public.account_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  auto_save_creations boolean not null default true,
  publish_public_by_default boolean not null default false,
  personalized_recommendations boolean not null default true,
  analytics_consent boolean not null default false,
  discoverable_profile boolean not null default true,
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists private.account_action_idempotency (
  user_id uuid not null references public.profiles(id) on delete cascade,
  action text not null,
  idempotency_key uuid not null,
  request_fingerprint text not null check (request_fingerprint ~ '^[0-9a-f]{64}$'),
  response_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, action, idempotency_key),
  check (action in ('profile.update','preferences.update','export.request','deletion.request','deletion.cancel'))
);

create table if not exists public.account_data_export_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending'
    check (status in ('pending','processing','ready','failed','cancelled','expired')),
  format text not null default 'json' check (format = 'json'),
  object_path text,
  size_bytes bigint check (size_bytes is null or size_bytes between 0 and 52428800),
  checksum_sha256 text check (checksum_sha256 is null or checksum_sha256 ~ '^[0-9a-f]{64}$'),
  error_code text,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 10),
  worker_id text,
  lease_expires_at timestamptz,
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  check (object_path is null or object_path ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\\.json$')
);

create table if not exists public.account_deletion_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  subject_hash text not null check (subject_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'scheduled'
    check (status in ('scheduled','executing','cancelled','completed','failed')),
  version bigint not null default 1 check (version > 0),
  requested_at timestamptz not null default now(),
  scheduled_for timestamptz not null,
  cancelled_at timestamptz,
  started_at timestamptz,
  completed_at timestamptz,
  attempt_count smallint not null default 0 check (attempt_count between 0 and 10),
  worker_id text,
  lease_expires_at timestamptz,
  last_error_code text,
  updated_at timestamptz not null default now()
);

create table if not exists public.account_security_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  subject_hash text not null check (subject_hash ~ '^[0-9a-f]{64}$'),
  event_type text not null
    check (event_type in ('profile.updated','preferences.updated','export.requested','export.ready','export.failed','deletion.scheduled','deletion.cancelled','deletion.completed','deletion.failed')),
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists account_export_jobs_user_requested_idx
on public.account_data_export_jobs(user_id, requested_at desc, id desc);

create index if not exists account_export_jobs_claim_idx
on public.account_data_export_jobs(requested_at, id)
where status = 'pending';

create unique index if not exists account_export_jobs_one_active_idx
on public.account_data_export_jobs(user_id)
where status in ('pending','processing');

create index if not exists account_deletion_requests_user_requested_idx
on public.account_deletion_requests(user_id, requested_at desc)
where user_id is not null;

create unique index if not exists account_deletion_requests_one_active_idx
on public.account_deletion_requests(user_id)
where user_id is not null and status in ('scheduled','executing');

create index if not exists account_deletion_requests_claim_idx
on public.account_deletion_requests(scheduled_for, id)
where status = 'scheduled';

create index if not exists account_security_events_user_created_idx
on public.account_security_events(user_id, created_at desc, id desc)
where user_id is not null;

alter table public.account_preferences enable row level security;
alter table private.account_action_idempotency enable row level security;
alter table public.account_data_export_jobs enable row level security;
alter table public.account_deletion_requests enable row level security;
alter table public.account_security_events enable row level security;

revoke all on table public.account_preferences, public.account_data_export_jobs,
  public.account_deletion_requests, public.account_security_events
from public, anon, authenticated, service_role;
revoke all on table private.account_action_idempotency
from public, anon, authenticated, service_role;

grant select, insert, update, delete on table public.account_preferences,
  public.account_data_export_jobs
to service_role;
grant select, insert, update on table public.account_deletion_requests
to service_role;
grant select, insert on table public.account_security_events,
  private.account_action_idempotency
to service_role;
grant delete on table private.account_action_idempotency to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values
  ('profile-avatars','profile-avatars',true,2097152,array['image/jpeg','image/png','image/webp']::text[]),
  ('account-exports','account-exports',false,52428800,array['application/json']::text[])
on conflict(id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.account_session_is_active()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists(
    select 1
    from public.profiles profile
    where profile.id = (select auth.uid())
      and profile.account_status in ('active','deletion_scheduled')
  )
$$;

revoke all on function public.account_session_is_active()
from public, anon, authenticated, service_role;
grant execute on function public.account_session_is_active()
to authenticated, service_role;

drop policy if exists "account owners upload profile avatars" on storage.objects;
drop policy if exists "account owners read profile avatar objects" on storage.objects;
drop policy if exists "account owners delete profile avatars" on storage.objects;

create policy "account owners upload profile avatars"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'profile-avatars'
  and (select public.account_session_is_active())
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create policy "account owners read profile avatar objects"
on storage.objects for select to authenticated
using (
  bucket_id = 'profile-avatars'
  and (select public.account_session_is_active())
  and owner_id = (select auth.uid())::text
);

create policy "account owners delete profile avatars"
on storage.objects for delete to authenticated
using (
  bucket_id = 'profile-avatars'
  and (select public.account_session_is_active())
  and owner_id = (select auth.uid())::text
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

create or replace function private.account_subject_hash(p_user_id uuid)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_user_id::text,'utf8'),'sha256'),
    'hex'
  )
$$;

create or replace function private.account_payload_fingerprint(p_payload jsonb)
returns text
language sql
immutable
security invoker
set search_path = ''
as $$
  select pg_catalog.encode(
    extensions.digest(pg_catalog.convert_to(p_payload::text,'utf8'),'sha256'),
    'hex'
  )
$$;

revoke all on function private.account_subject_hash(uuid),
  private.account_payload_fingerprint(jsonb)
from public, anon, authenticated, service_role;
grant execute on function private.account_subject_hash(uuid),
  private.account_payload_fingerprint(jsonb)
to service_role;

create or replace function public.get_account_center(p_user_id uuid)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select jsonb_build_object(
    'profile', jsonb_build_object(
      'display_name', p.display_name,
      'avatar_url', p.avatar_url,
      'avatar_object_path', p.avatar_object_path,
      'bio', p.bio,
      'version', p.profile_version,
      'account_status', p.account_status,
      'updated_at', p.updated_at
    ),
    'preferences', jsonb_build_object(
      'auto_save_creations', coalesce(pref.auto_save_creations,true),
      'publish_public_by_default', coalesce(pref.publish_public_by_default,false),
      'personalized_recommendations', coalesce(pref.personalized_recommendations,true),
      'analytics_consent', coalesce(pref.analytics_consent,false),
      'discoverable_profile', coalesce(pref.discoverable_profile,true),
      'version', coalesce(pref.version,1),
      'updated_at', pref.updated_at
    ),
    'exports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', job.id,
        'status', case when job.status = 'ready' and job.expires_at <= now() then 'expired' else job.status end,
        'format', job.format,
        'requested_at', job.requested_at,
        'completed_at', job.completed_at,
        'expires_at', job.expires_at,
        'size_bytes', job.size_bytes,
        'error_code', job.error_code
      ) order by job.requested_at desc,job.id desc)
      from (
        select * from public.account_data_export_jobs
        where user_id = p_user_id
        order by requested_at desc,id desc
        limit 5
      ) job
    ),'[]'::jsonb),
    'deletion', (
      select jsonb_build_object(
        'id', request.id,
        'status', request.status,
        'version', request.version,
        'requested_at', request.requested_at,
        'scheduled_for', request.scheduled_for,
        'cancelled_at', request.cancelled_at
      )
      from public.account_deletion_requests request
      where request.user_id = p_user_id
      order by request.requested_at desc
      limit 1
    )
  )
  from public.profiles p
  left join public.account_preferences pref on pref.user_id = p.id
  where p.id = p_user_id
$$;

create or replace function public.update_account_profile(
  p_user_id uuid,
  p_expected_version bigint,
  p_display_name text,
  p_bio text,
  p_avatar_url text,
  p_avatar_object_path text,
  p_idempotency_key uuid
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_display_name,''));
  v_bio text := nullif(btrim(coalesce(p_bio,'')),'');
  v_avatar_url text := nullif(btrim(coalesce(p_avatar_url,'')),'');
  v_avatar_path text := nullif(btrim(coalesce(p_avatar_object_path,'')),'');
  v_fingerprint text;
  v_existing private.account_action_idempotency%rowtype;
  v_profile public.profiles%rowtype;
  v_response jsonb;
begin
  if char_length(v_name) not between 1 and 40 or char_length(coalesce(v_bio,'')) > 160 then
    raise exception 'ACCOUNT_PROFILE_INVALID';
  end if;
  if v_avatar_url is not null and (char_length(v_avatar_url) > 2048 or v_avatar_url not like 'https://%') then
    raise exception 'ACCOUNT_AVATAR_URL_INVALID';
  end if;
  if v_avatar_path is not null and v_avatar_path not like p_user_id::text || '/%' then
    raise exception 'ACCOUNT_AVATAR_PATH_INVALID';
  end if;
  v_fingerprint := private.account_payload_fingerprint(jsonb_build_object(
    'expected_version',p_expected_version,'display_name',v_name,'bio',v_bio,
    'avatar_url',v_avatar_url,'avatar_object_path',v_avatar_path
  ));
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':profile:' || p_idempotency_key::text,0));
  select * into v_existing from private.account_action_idempotency
  where user_id=p_user_id and action='profile.update' and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.request_fingerprint <> v_fingerprint then raise exception 'ACCOUNT_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.response_payload;
  end if;
  update public.profiles set
    display_name=v_name,bio=v_bio,avatar_url=v_avatar_url,avatar_object_path=v_avatar_path,
    profile_version=profile_version+1,updated_at=now()
  where id=p_user_id and profile_version=p_expected_version
    and account_status in ('active','deletion_scheduled')
  returning * into v_profile;
  if not found then raise exception 'ACCOUNT_PROFILE_VERSION_CONFLICT'; end if;
  v_response := jsonb_build_object(
    'display_name',v_profile.display_name,'bio',v_profile.bio,'avatar_url',v_profile.avatar_url,
    'avatar_object_path',v_profile.avatar_object_path,'version',v_profile.profile_version,
    'account_status',v_profile.account_status,'updated_at',v_profile.updated_at
  );
  insert into public.account_security_events(user_id,subject_hash,event_type,summary)
  values(p_user_id,private.account_subject_hash(p_user_id),'profile.updated',jsonb_build_object('version',v_profile.profile_version));
  insert into private.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
  values(p_user_id,'profile.update',p_idempotency_key,v_fingerprint,v_response);
  return v_response;
end
$$;

create or replace function public.update_account_preferences(
  p_user_id uuid,
  p_expected_version bigint,
  p_auto_save_creations boolean,
  p_publish_public_by_default boolean,
  p_personalized_recommendations boolean,
  p_analytics_consent boolean,
  p_discoverable_profile boolean,
  p_idempotency_key uuid
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fingerprint text;
  v_existing private.account_action_idempotency%rowtype;
  v_preferences public.account_preferences%rowtype;
  v_response jsonb;
begin
  if not exists(
    select 1 from public.profiles
    where id=p_user_id and account_status in ('active','deletion_scheduled')
  ) then
    raise exception 'ACCOUNT_INACTIVE';
  end if;
  v_fingerprint := private.account_payload_fingerprint(jsonb_build_object(
    'expected_version',p_expected_version,'auto_save_creations',p_auto_save_creations,
    'publish_public_by_default',p_publish_public_by_default,
    'personalized_recommendations',p_personalized_recommendations,
    'analytics_consent',p_analytics_consent,'discoverable_profile',p_discoverable_profile
  ));
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':preferences:' || p_idempotency_key::text,0));
  select * into v_existing from private.account_action_idempotency
  where user_id=p_user_id and action='preferences.update' and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.request_fingerprint <> v_fingerprint then raise exception 'ACCOUNT_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.response_payload;
  end if;
  if p_expected_version <> 1 and not exists(select 1 from public.account_preferences where user_id=p_user_id) then
    raise exception 'ACCOUNT_PREFERENCES_VERSION_CONFLICT';
  end if;
  insert into public.account_preferences(
    user_id,auto_save_creations,publish_public_by_default,personalized_recommendations,
    analytics_consent,discoverable_profile,version,updated_at
  ) values(
    p_user_id,p_auto_save_creations,p_publish_public_by_default,p_personalized_recommendations,
    p_analytics_consent,p_discoverable_profile,2,now()
  )
  on conflict(user_id) do update set
    auto_save_creations=excluded.auto_save_creations,
    publish_public_by_default=excluded.publish_public_by_default,
    personalized_recommendations=excluded.personalized_recommendations,
    analytics_consent=excluded.analytics_consent,
    discoverable_profile=excluded.discoverable_profile,
    version=public.account_preferences.version+1,
    updated_at=now()
  where public.account_preferences.version=p_expected_version
  returning * into v_preferences;
  if not found then raise exception 'ACCOUNT_PREFERENCES_VERSION_CONFLICT'; end if;
  v_response := to_jsonb(v_preferences) - 'user_id' - 'created_at';
  insert into public.account_security_events(user_id,subject_hash,event_type,summary)
  values(p_user_id,private.account_subject_hash(p_user_id),'preferences.updated',jsonb_build_object('version',v_preferences.version));
  insert into private.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
  values(p_user_id,'preferences.update',p_idempotency_key,v_fingerprint,v_response);
  return v_response;
end
$$;

create or replace function public.request_account_data_export(p_user_id uuid,p_idempotency_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fingerprint text := private.account_payload_fingerprint(jsonb_build_object('format','json'));
  v_existing private.account_action_idempotency%rowtype;
  v_job public.account_data_export_jobs%rowtype;
  v_response jsonb;
begin
  if not exists(
    select 1 from public.profiles
    where id=p_user_id and account_status in ('active','deletion_scheduled')
  ) then
    raise exception 'ACCOUNT_INACTIVE';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':export:' || p_idempotency_key::text,0));
  select * into v_existing from private.account_action_idempotency
  where user_id=p_user_id and action='export.request' and idempotency_key=p_idempotency_key;
  if found then return v_existing.response_payload; end if;
  select * into v_job from public.account_data_export_jobs
  where user_id=p_user_id and status in ('pending','processing')
  order by requested_at desc limit 1;
  if not found then
    if (select count(*) from public.account_data_export_jobs where user_id=p_user_id and requested_at >= now()-interval '24 hours') >= 3 then
      raise exception 'ACCOUNT_EXPORT_RATE_LIMITED';
    end if;
    insert into public.account_data_export_jobs(user_id) values(p_user_id) returning * into v_job;
    insert into public.account_security_events(user_id,subject_hash,event_type,summary)
    values(p_user_id,private.account_subject_hash(p_user_id),'export.requested',jsonb_build_object('job_id',v_job.id));
  end if;
  v_response := jsonb_build_object('id',v_job.id,'status',v_job.status,'format',v_job.format,'requested_at',v_job.requested_at);
  insert into private.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
  values(p_user_id,'export.request',p_idempotency_key,v_fingerprint,v_response);
  return v_response;
end
$$;

create or replace function public.claim_account_data_export(p_worker_id text,p_lease_seconds integer default 300)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v_job public.account_data_export_jobs%rowtype;
begin
  select * into v_job from public.account_data_export_jobs
  where status='pending' or (status='processing' and lease_expires_at<now())
  order by requested_at,id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.account_data_export_jobs set
    status='processing',worker_id=left(p_worker_id,160),lease_expires_at=now()+make_interval(secs=>least(900,greatest(30,p_lease_seconds))),
    started_at=coalesce(started_at,now()),attempt_count=attempt_count+1,updated_at=now()
  where id=v_job.id returning * into v_job;
  return jsonb_build_object('id',v_job.id,'user_id',v_job.user_id,'attempt_count',v_job.attempt_count);
end
$$;

create or replace function public.finish_account_data_export(
  p_job_id uuid,p_worker_id text,p_object_path text,p_size_bytes bigint,p_checksum_sha256 text,p_error_code text default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v_job public.account_data_export_jobs%rowtype;
begin
  if p_error_code is null and p_object_path is distinct from (
    select job.user_id::text || '/' || job.id::text || '.json'
    from public.account_data_export_jobs job where job.id=p_job_id
  ) then
    raise exception 'ACCOUNT_EXPORT_PATH_INVALID';
  end if;
  update public.account_data_export_jobs set
    status=case when p_error_code is null then 'ready' else 'failed' end,
    object_path=case when p_error_code is null then p_object_path else null end,
    size_bytes=case when p_error_code is null then p_size_bytes else null end,
    checksum_sha256=case when p_error_code is null then p_checksum_sha256 else null end,
    error_code=left(p_error_code,120),completed_at=now(),
    expires_at=case when p_error_code is null then now()+interval '24 hours' else null end,
    lease_expires_at=null,updated_at=now()
  where id=p_job_id and status='processing' and worker_id=p_worker_id
  returning * into v_job;
  if not found then raise exception 'ACCOUNT_EXPORT_LEASE_LOST'; end if;
  insert into public.account_security_events(user_id,subject_hash,event_type,summary)
  values(v_job.user_id,private.account_subject_hash(v_job.user_id),case when p_error_code is null then 'export.ready' else 'export.failed' end,jsonb_build_object('job_id',v_job.id));
  return jsonb_build_object('id',v_job.id,'status',v_job.status,'expires_at',v_job.expires_at);
end
$$;

create or replace function public.request_account_deletion(p_user_id uuid,p_idempotency_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fingerprint text := private.account_payload_fingerprint(jsonb_build_object('cooling_off_days',7));
  v_existing private.account_action_idempotency%rowtype;
  v_request public.account_deletion_requests%rowtype;
  v_response jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':deletion:' || p_idempotency_key::text,0));
  select * into v_existing from private.account_action_idempotency
  where user_id=p_user_id and action='deletion.request' and idempotency_key=p_idempotency_key;
  if found then return v_existing.response_payload; end if;
  if not exists(
    select 1 from public.profiles where id=p_user_id and account_status='active'
  ) then
    raise exception 'ACCOUNT_INACTIVE';
  end if;
  if exists(
    select 1 from public.stores
    where owner_id=p_user_id and status in ('draft','active')
  ) then
    raise exception 'ACCOUNT_DELETION_STORE_OWNER';
  end if;
  if exists(
    select 1 from public.platform_admin_role_assignments
    where user_id=p_user_id and status='active'
      and (expires_at is null or expires_at>now())
  ) or exists(
    select 1 from public.platform_admin_takeover_plans
    where candidate_user_id=p_user_id and status='armed' and expires_at>now()
  ) then
    raise exception 'ACCOUNT_DELETION_PRIVILEGED_ACCOUNT';
  end if;
  select * into v_request from public.account_deletion_requests
  where user_id=p_user_id and status in ('scheduled','executing') order by requested_at desc limit 1;
  if not found then
    insert into public.account_deletion_requests(user_id,subject_hash,scheduled_for)
    values(p_user_id,private.account_subject_hash(p_user_id),now()+interval '7 days') returning * into v_request;
    update public.profiles set account_status='deletion_scheduled',updated_at=now() where id=p_user_id;
    insert into public.account_security_events(user_id,subject_hash,event_type,summary)
    values(p_user_id,private.account_subject_hash(p_user_id),'deletion.scheduled',jsonb_build_object('request_id',v_request.id,'scheduled_for',v_request.scheduled_for));
  end if;
  v_response := jsonb_build_object('id',v_request.id,'status',v_request.status,'version',v_request.version,'requested_at',v_request.requested_at,'scheduled_for',v_request.scheduled_for);
  insert into private.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
  values(p_user_id,'deletion.request',p_idempotency_key,v_fingerprint,v_response);
  return v_response;
end
$$;

create or replace function public.cancel_account_deletion(p_user_id uuid,p_request_id uuid,p_expected_version bigint,p_idempotency_key uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_fingerprint text := private.account_payload_fingerprint(jsonb_build_object('request_id',p_request_id,'expected_version',p_expected_version));
  v_existing private.account_action_idempotency%rowtype;
  v_request public.account_deletion_requests%rowtype;
  v_response jsonb;
begin
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text || ':deletion-cancel:' || p_idempotency_key::text,0));
  select * into v_existing from private.account_action_idempotency
  where user_id=p_user_id and action='deletion.cancel' and idempotency_key=p_idempotency_key;
  if found then
    if v_existing.request_fingerprint<>v_fingerprint then raise exception 'ACCOUNT_IDEMPOTENCY_CONFLICT'; end if;
    return v_existing.response_payload;
  end if;
  update public.account_deletion_requests set status='cancelled',version=version+1,cancelled_at=now(),updated_at=now()
  where id=p_request_id and user_id=p_user_id and status='scheduled' and version=p_expected_version
  returning * into v_request;
  if not found then raise exception 'ACCOUNT_DELETION_NOT_CANCELLABLE'; end if;
  update public.profiles set account_status='active',updated_at=now() where id=p_user_id;
  v_response:=jsonb_build_object('id',v_request.id,'status',v_request.status,'version',v_request.version,'cancelled_at',v_request.cancelled_at,'scheduled_for',v_request.scheduled_for);
  insert into public.account_security_events(user_id,subject_hash,event_type,summary)
  values(p_user_id,private.account_subject_hash(p_user_id),'deletion.cancelled',jsonb_build_object('request_id',v_request.id));
  insert into private.account_action_idempotency(user_id,action,idempotency_key,request_fingerprint,response_payload)
  values(p_user_id,'deletion.cancel',p_idempotency_key,v_fingerprint,v_response);
  return v_response;
end
$$;

create or replace function public.claim_due_account_deletion(p_worker_id text,p_lease_seconds integer default 300)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v_request public.account_deletion_requests%rowtype;
begin
  select * into v_request from public.account_deletion_requests
  where (status='scheduled' and scheduled_for<=now()) or (status='executing' and lease_expires_at<now())
  order by scheduled_for,id limit 1 for update skip locked;
  if not found then return null; end if;
  update public.account_deletion_requests set
    status='executing',started_at=coalesce(started_at,now()),worker_id=left(p_worker_id,160),
    lease_expires_at=now()+make_interval(secs=>least(900,greatest(30,p_lease_seconds))),
    attempt_count=attempt_count+1,version=version+1,updated_at=now()
  where id=v_request.id returning * into v_request;
  update public.profiles set account_status='deletion_executing',updated_at=now() where id=v_request.user_id;
  return jsonb_build_object('id',v_request.id,'user_id',v_request.user_id,'attempt_count',v_request.attempt_count);
end
$$;

create or replace function public.finish_account_deletion(p_request_id uuid,p_worker_id text,p_error_code text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v_request public.account_deletion_requests%rowtype;
begin
  select * into v_request from public.account_deletion_requests
  where id=p_request_id and status='executing' and worker_id=p_worker_id for update;
  if not found then raise exception 'ACCOUNT_DELETION_LEASE_LOST'; end if;
  if p_error_code is null then
    delete from public.favorites where user_id=v_request.user_id;
    delete from public.cart_items where user_id=v_request.user_id;
    delete from public.addresses where user_id=v_request.user_id;
    delete from public.notifications where user_id=v_request.user_id;
    delete from public.notification_preferences where user_id=v_request.user_id;
    delete from public.account_search_history where user_id=v_request.user_id;
    delete from public.content_follows
      where follower_id=v_request.user_id or creator_id=v_request.user_id;
    delete from public.content_reactions where user_id=v_request.user_id;
    update public.content_comments set
      user_id=null,body='账号已注销',status='deleted',deleted_at=coalesce(deleted_at,now()),updated_at=now()
    where user_id=v_request.user_id;
    update public.content_reports set reporter_id=null,details='',updated_at=now()
    where reporter_id=v_request.user_id;
    update public.creation_projects set
      user_id=null,title='已注销用户的作品',payload='{}'::jsonb,updated_at=now()
    where user_id=v_request.user_id;
    update public.generation_jobs set
      user_id=null,prompt='账号已注销',input='{}'::jsonb,error_message=null
    where user_id=v_request.user_id;
    update public.display_scenes set
      user_id=null,prompt='账号已注销',input='{}'::jsonb
    where user_id=v_request.user_id;
    delete from public.account_preferences where user_id=v_request.user_id;
    delete from public.account_data_export_jobs where user_id=v_request.user_id;
    delete from private.account_action_idempotency where user_id=v_request.user_id;
    update public.profiles set
      display_name='已注销用户',avatar_url=null,avatar_object_path=null,bio=null,
      account_status='deleted',profile_version=profile_version+1,updated_at=now()
    where id=v_request.user_id;
    update public.account_deletion_requests set
      user_id=null,status='completed',completed_at=now(),lease_expires_at=null,updated_at=now()
    where id=p_request_id returning * into v_request;
    insert into public.account_security_events(user_id,subject_hash,event_type,summary)
    values(null,v_request.subject_hash,'deletion.completed',jsonb_build_object('request_id',v_request.id));
  elsif v_request.attempt_count < 5 then
    update public.account_deletion_requests set status='scheduled',scheduled_for=now()+interval '1 hour',last_error_code=left(p_error_code,120),lease_expires_at=null,updated_at=now()
    where id=p_request_id returning * into v_request;
    update public.profiles set account_status='deletion_executing',updated_at=now() where id=v_request.user_id;
  else
    update public.account_deletion_requests set status='failed',last_error_code=left(p_error_code,120),lease_expires_at=null,updated_at=now()
    where id=p_request_id returning * into v_request;
    update public.profiles set account_status='active',updated_at=now() where id=v_request.user_id;
    insert into public.account_security_events(user_id,subject_hash,event_type,summary)
    values(v_request.user_id,v_request.subject_hash,'deletion.failed',jsonb_build_object('request_id',v_request.id));
  end if;
  return jsonb_build_object('id',v_request.id,'status',v_request.status);
end
$$;

revoke all on function public.get_account_center(uuid),
  public.update_account_profile(uuid,bigint,text,text,text,text,uuid),
  public.update_account_preferences(uuid,bigint,boolean,boolean,boolean,boolean,boolean,uuid),
  public.request_account_data_export(uuid,uuid),
  public.claim_account_data_export(text,integer),
  public.finish_account_data_export(uuid,text,text,bigint,text,text),
  public.request_account_deletion(uuid,uuid),
  public.cancel_account_deletion(uuid,uuid,bigint,uuid),
  public.claim_due_account_deletion(text,integer),
  public.finish_account_deletion(uuid,text,text)
from public, anon, authenticated, service_role;

grant execute on function public.get_account_center(uuid),
  public.update_account_profile(uuid,bigint,text,text,text,text,uuid),
  public.update_account_preferences(uuid,bigint,boolean,boolean,boolean,boolean,boolean,uuid),
  public.request_account_data_export(uuid,uuid),
  public.claim_account_data_export(text,integer),
  public.finish_account_data_export(uuid,text,text,bigint,text,text),
  public.request_account_deletion(uuid,uuid),
  public.cancel_account_deletion(uuid,uuid,bigint,uuid),
  public.claim_due_account_deletion(text,integer),
  public.finish_account_deletion(uuid,text,text)
to service_role;

-- A soft-deleted Auth record can leave an already-issued JWT valid until its
-- normal expiry. Add one restrictive boundary to every current public RLS
-- table so an executing/deleted account cannot use that stale token. Future
-- public RLS tables must receive the same policy in their creating migration.
do $$
declare
  target record;
begin
  for target in
    select namespace.nspname as schema_name,class.relname as table_name
    from pg_class class
    join pg_namespace namespace on namespace.oid=class.relnamespace
    where namespace.nspname='public'
      and class.relkind in ('r','p')
      and class.relrowsecurity
  loop
    execute format(
      'drop policy if exists %I on %I.%I',
      'active account session boundary',target.schema_name,target.table_name
    );
    execute format(
      'create policy %I on %I.%I as restrictive for all to authenticated using ((select public.account_session_is_active())) with check ((select public.account_session_is_active()))',
      'active account session boundary',target.schema_name,target.table_name
    );
  end loop;
end
$$;

comment on table public.account_preferences is 'Server-owned cross-device account and privacy preferences.';
comment on table public.account_data_export_jobs is 'Private asynchronous personal-data export queue; object paths never reach public projections.';
comment on table public.account_deletion_requests is 'Cooling-off account deletion lifecycle with worker leases and retry evidence.';
comment on table public.account_security_events is 'Privacy-minimized append-only account lifecycle audit trail.';
