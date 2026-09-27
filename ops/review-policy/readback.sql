BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout='5s';
SET LOCAL standard_conforming_strings=on;
SELECT jsonb_build_object(
      'schema',(SELECT jsonb_agg(to_jsonb(s) ORDER BY version) FROM ai_operations.schema_version s),
      'settings',(SELECT to_jsonb(s) FROM ai_operations.settings s WHERE singleton),
      'allowance',(SELECT to_jsonb(a) FROM public.agent_model_allowances a WHERE id='ai-staging-20260911-mobile-34bcd682'),
      'provision',(SELECT to_jsonb(p) FROM public.agent_model_allowance_provisions p WHERE allowance_id='ai-staging-20260911-mobile-34bcd682'),
      'bindings',(SELECT jsonb_agg(to_jsonb(b) ORDER BY capability) FROM ai_operations.bindings b));
SELECT jsonb_build_object(
 'activeTasks',(SELECT count(*) FROM public.agent_runtime_tasks WHERE status IN ('queued','running')),
 'invocations',(SELECT count(*) FROM public.agent_model_invocations WHERE allowance_id='ai-staging-20260911-mobile-34bcd682'),
 'unresolved',(SELECT count(*) FROM public.agent_model_invocations WHERE allowance_id='ai-staging-20260911-mobile-34bcd682' AND receipt IS NULL),
 'monthlyLedger',(SELECT count(*) FROM ai_operations.calls));
ROLLBACK;
