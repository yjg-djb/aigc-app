create index if not exists ai_worker_heartbeats_current_job_idx
  on public.ai_worker_heartbeats(current_job_id)
  where current_job_id is not null;
