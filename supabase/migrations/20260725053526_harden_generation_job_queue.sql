-- Keep API enqueueing separate from long-running image generation workers.
alter table public.generation_jobs
  add column if not exists updated_at timestamptz,
  add column if not exists started_at timestamptz,
  add column if not exists cancel_requested_at timestamptz,
  add column if not exists attempt_count integer;

update public.generation_jobs
set
  updated_at = coalesce(updated_at, completed_at, created_at, now()),
  attempt_count = coalesce(attempt_count, case when status in ('processing', 'completed', 'failed') then 1 else 0 end),
  started_at = coalesce(
    started_at,
    case when status in ('processing', 'completed', 'failed') then created_at end
  )
where
  updated_at is null
  or attempt_count is null
  or (started_at is null and status in ('processing', 'completed', 'failed'));

alter table public.generation_jobs
  alter column updated_at set default now(),
  alter column updated_at set not null,
  alter column attempt_count set default 0,
  alter column attempt_count set not null;

alter table public.generation_jobs
  drop constraint if exists generation_jobs_attempt_count_check,
  drop constraint if exists generation_jobs_status_check;

alter table public.generation_jobs
  add constraint generation_jobs_attempt_count_check
    check (attempt_count >= 0),
  add constraint generation_jobs_status_check
    check (
      status in (
        'queued',
        'processing',
        'completed',
        'failed',
        'cancel_requested',
        'cancelled'
      )
    );

create index if not exists generation_jobs_queue_created_idx
  on public.generation_jobs(created_at)
  where status = 'queued';

create index if not exists generation_jobs_stale_processing_idx
  on public.generation_jobs(started_at)
  where status in ('processing', 'cancel_requested');

comment on column public.generation_jobs.started_at is
  'Timestamp of the latest worker claim; used to recover stale generation work.';

comment on column public.generation_jobs.cancel_requested_at is
  'Timestamp when the owner requested cancellation of a running generation.';

comment on column public.generation_jobs.attempt_count is
  'Number of times a worker has atomically claimed the generation job.';
