-- Native Android 13 test, 2026-09-27 09:40--10:40 Asia/Shanghai.
-- Read-only, bounded, no prompts, account identifiers, URLs, request bodies or credentials.
-- Match returned timestamps with native-creation-display-v1-results.json.
-- A time window alone does not prove that every row belongs to the tester.
\set ON_ERROR_STOP on
\pset pager off
BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';

SELECT json_build_object('kind','dialogue','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(t.id::text),12) turn_ref,t.state,t.failure_code,
  t.created_at,t.started_at,t.finished_at,
  round(extract(epoch FROM t.started_at-t.created_at)::numeric,3) queue_seconds,
  round(extract(epoch FROM t.finished_at-t.started_at)::numeric,3) dialogue_seconds,
  i.state intent_state,i.failure_code intent_failure,
  CASE WHEN i.task_id IS NOT NULL THEN left(md5(i.task_id::text),12) END generation_ref,
  i.updated_at intent_updated_at
 FROM ai_designer_turns t LEFT JOIN designer_generation.intents i ON i.id=t.id
 WHERE t.created_at >= '2026-09-27T01:40:40Z'::timestamptz
   AND t.created_at < '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY t.created_at LIMIT 20
) r;

SELECT json_build_object('kind','generation','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(j.id::text),12) generation_ref,
  left(md5(coalesce(cs.task_id,ds.task_id)::text),12) engine_ref,
  a.agent,j.status,j.error_code,j.provider,j.model,j.provider_invoked,j.attempt_count,
  j.created_at,j.started_at,j.completed_at,
  round(extract(epoch FROM j.started_at-j.created_at)::numeric,3) queue_seconds,
  round(extract(epoch FROM j.completed_at-j.started_at)::numeric,3) execution_seconds,
  c.status credit_status,c.credits,c.settled_at
 FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 LEFT JOIN ai_credit_reservations c ON c.generation_id=j.id AND c.attempt_count=greatest(1,j.attempt_count)
 WHERE j.created_at >= '2026-09-27T01:40:40Z'::timestamptz
   AND j.created_at < '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY j.created_at LIMIT 20
) r;

SELECT to_regclass('public.agent_runtime_tasks') IS NOT NULL
 AND to_regclass('public.agent_runtime_task_traces') IS NOT NULL AS has_engine \gset
\if :has_engine
WITH selected AS (
 SELECT coalesce(cs.task_id,ds.task_id) task_id
 FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 WHERE j.created_at >= '2026-09-27T01:40:40Z'::timestamptz
   AND j.created_at < '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY j.created_at LIMIT 20
)
SELECT json_build_object('kind','stages','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(t.id::text),12) engine_ref,t.operation,t.status,
  e.sequence,e.event->>'occurred_at' occurred_at,e.event->>'event_type' event_type,
  e.event->>'status' event_status,e.event->'data'->>'stage' stage,
  CASE WHEN e.event->'data'->>'failure_code' ~ '^[A-Za-z0-9_.:-]{1,120}$'
    THEN e.event->'data'->>'failure_code' END failure_code,
  e.event->'data'->>'http_status' http_status,
  e.event->'data'->>'quality_passed' quality_passed,
  e.event->'data'->>'visual_reviewed' visual_reviewed,
  e.event->'data'->>'visual_passed' visual_passed
 FROM selected s JOIN agent_runtime_tasks t ON t.id=s.task_id
 JOIN agent_runtime_task_traces e ON e.task_id=t.id
 ORDER BY t.snapshot->>'created_at',e.sequence LIMIT 250
) r;
\endif

SELECT to_regclass('public.agent_model_invocations') IS NOT NULL AS has_calls \gset
\if :has_calls
WITH selected AS (
 SELECT coalesce(cs.task_id,ds.task_id) task_id
 FROM ai_generation_jobs j JOIN ai_agent_app_tasks a ON a.generation_id=j.id
 LEFT JOIN ai_agent_submissions cs ON cs.generation_id=j.id
 LEFT JOIN ai_display_agent_submissions ds ON ds.generation_id=j.id
 WHERE j.created_at >= '2026-09-27T01:40:40Z'::timestamptz
   AND j.created_at < '2026-09-27T02:41:00Z'::timestamptz
 ORDER BY j.created_at LIMIT 20
)
SELECT json_build_object('kind','model_calls','rows',coalesce(json_agg(r),'[]'::json)) FROM (
 SELECT left(md5(m.task_id::text),12) engine_ref,m.capability,m.started_at,m.completed_at,
  round(extract(epoch FROM m.completed_at-m.started_at)::numeric,3) receipt_seconds,
  m.receipt IS NOT NULL has_receipt
 FROM selected s JOIN agent_model_invocations m ON m.task_id=s.task_id
 ORDER BY m.started_at LIMIT 60
) r;
\else
\echo MODEL_JOURNAL_NOT_IN_THIS_DATABASE
\endif
ROLLBACK;
-- execution_seconds includes orchestration/model/review/storage.
-- receipt_seconds includes transport/provider/response capture/journal commit.
-- Neither is isolated vendor inference. Missing receipt is not zero seconds or retry permission.
