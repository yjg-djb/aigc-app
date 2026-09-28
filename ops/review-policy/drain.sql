-- One statement, inside the caller's REPEATABLE READ READ ONLY transaction.
-- Counts only: never task inputs, image references, credentials or provider receipts.
SELECT jsonb_build_object(
 'protocol_version',1,
 'observed_at',to_char(statement_timestamp() AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'counters',jsonb_build_object(
  'modelUnresolved',(SELECT count(*) FROM public.agent_model_invocations WHERE receipt IS NULL),
  'reservedCredits',(SELECT count(*) FROM public.ai_credit_reservations WHERE status='reserved'),
  'agentActive',(SELECT count(*) FROM public.agent_runtime_tasks WHERE status IN ('queued','running')),
  'apiActive',(SELECT count(*) FROM public.ai_generation_jobs WHERE status IN ('queued','processing')),
  'creativeSubmissionUnknown',(SELECT count(*) FROM public.ai_agent_submissions WHERE state IN ('dispatching','outcome_unknown')),
  'displaySubmissionUnknown',(SELECT count(*) FROM public.ai_display_agent_submissions WHERE state IN ('dispatching','outcome_unknown')),
  'designerActive',(SELECT count(*) FROM public.ai_designer_turns WHERE state IN ('queued','running')),
  'designerOutcomeUnknown',(SELECT count(*) FROM public.ai_designer_turns WHERE state='outcome_unknown'),
  'designerPendingIntents',(SELECT count(*) FROM designer_generation.intents WHERE state='pending'),
  'privatePublicationPending',(SELECT count(*) FROM public.ai_private_publications p
    JOIN public.ai_generation_jobs j ON j.id=p.generation_id WHERE j.status<>'completed'),
  'displayPublicationPending',(SELECT count(*) FROM public.ai_display_publications WHERE state<>'published'),
  'creativeMetadataPending',(SELECT count(*) FROM public.ai_agent_app_tasks a
    JOIN public.ai_generation_jobs j ON j.id=a.generation_id
    WHERE a.agent='creative' AND j.status='completed'
      AND NOT EXISTS(SELECT 1 FROM public.ai_confirmed_design_sources s WHERE s.generation_id=a.generation_id))
 )) AS drain_snapshot;
