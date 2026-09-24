-- Optional read-only evidence after the native test. No prompts, account IDs,
-- credentials, request bodies or image URLs. Correlate by test timestamps;
-- never assume every row in the time window belongs to this test.
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT json_build_object('checked_at',clock_timestamp(),'kind','dialogue',
  'rows',coalesce(json_agg(r),'[]'::json)) FROM (
  SELECT left(md5(t.id::text),12) AS turn_ref,t.state,t.failure_code,
    t.created_at,t.started_at,t.finished_at,
    round(extract(epoch FROM t.started_at-t.created_at)::numeric,3) AS queue_seconds,
    round(extract(epoch FROM t.finished_at-t.started_at)::numeric,3) AS dialogue_execution_seconds,
    i.state AS generation_intent_state,i.failure_code AS generation_intent_failure,
    CASE WHEN i.task_id IS NOT NULL THEN left(md5(i.task_id::text),12) END AS generation_ref,
    i.updated_at AS intent_state_updated_at
  FROM ai_designer_turns t LEFT JOIN designer_generation.intents i ON i.id=t.id
  WHERE t.created_at >= '2026-09-24T07:01:48.441Z'::timestamptz
  ORDER BY t.created_at DESC LIMIT 50
) r;
SELECT json_build_object('kind','generation',
  'rows',coalesce(json_agg(r),'[]'::json)) FROM (
  SELECT left(md5(j.id::text),12) AS generation_ref,a.agent,j.status,j.error_code,
    a.reason,j.provider,j.model,j.provider_invoked,j.attempt_count,
    j.created_at,j.started_at,j.completed_at,
    round(extract(epoch FROM j.started_at-j.created_at)::numeric,3) AS job_queue_seconds,
    round(extract(epoch FROM j.completed_at-j.started_at)::numeric,3) AS job_execution_seconds,
    c.status AS reservation_status,c.credits,c.settled_at
  FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id
  LEFT JOIN ai_credit_reservations c ON c.generation_id=j.id AND c.attempt_count=1
  WHERE j.created_at >= '2026-09-24T07:01:48.441Z'::timestamptz
  ORDER BY j.created_at DESC LIMIT 50
) r;
SELECT to_regclass('public.agent_runtime_tasks') IS NOT NULL AS has_engine \gset
\if :has_engine
SELECT json_build_object('kind','engine',
  'rows',coalesce(json_agg(r),'[]'::json)) FROM (
  SELECT left(md5(t.id::text),12) AS task_ref,t.operation,t.status,
    t.snapshot->>'created_at' AS created_at,t.snapshot->>'updated_at' AS updated_at,
    CASE WHEN t.snapshot->>'error' ~ '^[A-Za-z0-9_.: -]{1,120}$'
      THEN t.snapshot->>'error' ELSE NULL END AS error_type,
    (SELECT coalesce(json_agg(json_build_object(
      'at',e.event->>'occurred_at','event',e.event->>'event_type',
      'status',e.event->>'status','stage',e.event->'data'->>'stage',
      'error_type',e.event->'data'->>'error_type') ORDER BY e.sequence),'[]'::json)
      FROM agent_runtime_task_traces e WHERE e.task_id=t.id) AS stages
  FROM agent_runtime_tasks t
  WHERE (t.snapshot->>'created_at')::timestamptz >= '2026-09-24T07:01:48.441Z'::timestamptz
  ORDER BY t.snapshot->>'created_at' DESC LIMIT 20
) r;
\endif
ROLLBACK;
-- job_execution_seconds includes orchestration, model work, review and storage.
-- It is NOT an isolated provider-inference measurement.
