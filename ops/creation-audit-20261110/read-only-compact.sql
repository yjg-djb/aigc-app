BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='8s';
SET LOCAL lock_timeout='2s';
WITH owners AS (
 SELECT id,upper(left(id::text,8)) ido FROM public.profiles
 WHERE account_domain='consumer' AND upper(left(id::text,8)) IN ('1862094C','2E95F483')
), recent AS (
 SELECT o.ido,j.* FROM owners o CROSS JOIN LATERAL (
  SELECT * FROM public.ai_generation_jobs j WHERE j.user_id=o.id
  AND j.created_at>='2026-11-10T12:20:00Z' AND j.created_at<'2026-11-11T00:00:00Z'
  ORDER BY j.created_at DESC LIMIT 6) j
), linked AS (
 SELECT j.*,e.id engine_id,e.status engine_state,e.snapshot->>'error' engine_error
 FROM recent j LEFT JOIN public.ai_agent_submissions s ON s.generation_id=j.id AND s.user_id=j.user_id
 LEFT JOIN public.agent_runtime_tasks e ON e.id=s.task_id AND e.user_id=j.user_id AND e.project_id=j.project_id
)
SELECT jsonb_build_object('kind','task','ido',j.ido,'ref',left(md5(j.id::text),12),'at',j.created_at,
 'state',j.status,'error',j.error_code,'engineState',j.engine_state,
 'engineError',CASE WHEN j.engine_error ~ '^[A-Za-z0-9_.:-]{1,96}$' THEN j.engine_error ELSE 'omitted' END,
 'composition',j.input->'creative_agent'->'image'->'composition' IS NOT NULL,
 'lettering',j.input->'creative_agent'->'image'->'composition'->'lettering' IS NOT NULL,
 'billing',(SELECT jsonb_agg(jsonb_build_object('state',b.status,'credits',b.credits))
  FROM public.ai_credit_reservations b WHERE b.generation_id=j.id AND b.user_id=j.user_id),
 'events',(SELECT jsonb_agg(x.value ORDER BY x.sequence) FROM (
  SELECT t.sequence,jsonb_build_object('type',t.event->>'event_type','node',t.event->>'node','details',
   (SELECT jsonb_object_agg(k,v) FROM jsonb_each(coalesce(t.event->'data','{}'::jsonb)) kv(k,v)
    WHERE k IN ('failure_code','error_type','http_status','review_failure_code','quality_passed','visual_passed',
     'failed_asset_reviews','missing_requirement_count','violation_count','capability','generation_variant','asset_index')
    AND (jsonb_typeof(v) IN ('number','boolean','null') OR (jsonb_typeof(v)='string' AND v#>>'{}' ~ '^[A-Za-z0-9_.:-]{1,96}$')))) value
  FROM public.agent_runtime_task_traces t WHERE t.task_id=j.engine_id ORDER BY t.sequence DESC LIMIT 12) x),
 'reviews',(SELECT jsonb_agg(x.value ORDER BY x.started_at) FROM (
  SELECT m.started_at,jsonb_build_object('at',m.started_at,'review',
   (SELECT jsonb_object_agg(k,v) FROM jsonb_each(CASE WHEN jsonb_typeof(m.receipt->'output')='object' THEN m.receipt->'output' ELSE '{}'::jsonb END) kv(k,v)
    WHERE k IN ('passed','core_intent_preserved','product_structure_valid','hard_constraints_satisfied','concept_translation_valid',
     'manufacturing_plausible','user_intent_score','category_fit_score','missing_requirements','violations','rationale'))) value
  FROM public.agent_model_invocations m WHERE m.task_id=j.engine_id AND m.user_id=j.user_id AND m.project_id=j.project_id
   AND m.capability='vision' ORDER BY m.started_at DESC LIMIT 4) x)) FROM linked j;
SELECT jsonb_build_object('kind','work','ido',upper(left(r.user_id::text,8)),
 'ref',left(md5(r.generation_id::text),12),'state',r.state,'expires',r.expires_at,
 'savedExpires',s.expires_at,'retained',saved_work.retained(r.generation_id),'bytes',r.byte_length,'mime',r.content_type)
FROM public.ai_private_results r
JOIN public.ai_design_confirmations c ON c.generation_id=r.generation_id AND c.user_id=r.user_id
JOIN saved_work.private_results s ON s.generation_id=r.generation_id AND s.user_id=r.user_id
WHERE r.user_id IN (SELECT id FROM public.profiles WHERE account_domain='consumer' AND upper(left(id::text,8)) IN ('1862094C','2E95F483'))
ORDER BY r.created_at DESC LIMIT 12;
ROLLBACK;
