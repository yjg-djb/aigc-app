SELECT json_build_object(
  'jobs', (
    SELECT count(*) FROM public.ai_generation_jobs
    WHERE status IN ('queued', 'processing', 'cancel_requested')
  ),
  'agent', (
    SELECT count(*) FROM public.agent_runtime_tasks
    WHERE status IN ('queued', 'running')
  ),
  'text', (
    SELECT count(*) FROM public.ai_designer_turns
    WHERE state IN ('queued', 'running')
  ),
  'personal', (
    SELECT count(*) FROM public.ai_personal_try_on_media
    WHERE state IN ('reviewing', 'publishing')
  ),
  'pendingPayments', (
    SELECT count(*) FROM public.payments WHERE status = 'pending'
  ),
  'queries', (
    SELECT count(*) FROM public.payment_query_jobs
    WHERE status IN ('scheduled', 'leased', 'retry_wait', 'processing', 'running')
  ),
  'refunds', (
    SELECT count(*) FROM public.payment_refunds WHERE status IN ('pending', 'processing')
  ),
  'refundCommands', (
    SELECT count(*) FROM public.payment_refund_commands
    WHERE status IN ('pending', 'scheduled', 'leased', 'retry_wait', 'processing')
  ),
  'creativeCompletedWithoutConfirmedSource', (
    SELECT count(*) FROM public.ai_agent_app_tasks a
    JOIN public.ai_generation_jobs j ON j.id = a.generation_id
    WHERE a.agent = 'creative' AND j.status = 'completed'
      AND NOT EXISTS (
        SELECT 1 FROM public.ai_confirmed_design_sources s WHERE s.generation_id = j.id
      )
  ),
  'creativeDeliveryEligibleAnyScope', (
    SELECT count(*) FROM public.ai_agent_app_tasks a
    JOIN public.ai_generation_jobs j ON j.id = a.generation_id
    JOIN public.profiles p ON p.id = a.user_id AND p.account_status = 'active'
    WHERE a.agent = 'creative' AND j.status = 'completed'
      AND a.next_check_at <= current_timestamp
      AND (a.reason IS NULL OR a.reason NOT IN (
        'AI_AGENT_UPSTREAM_FAILED',
        'AI_AGENT_INPUT_REVIEW_REQUIRED',
        'AI_AGENT_CONTENT_REVIEW_REQUIRED'
      ))
      AND NOT EXISTS (
        SELECT 1 FROM public.ai_confirmed_design_sources s WHERE s.generation_id = j.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.ai_display_result_reviews r WHERE r.generation_id = j.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.ai_agent_app_failures f WHERE f.generation_id = j.id
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.ai_private_results r
        WHERE r.generation_id = j.id
          AND (r.state = 'revoked' OR r.expires_at <= current_timestamp)
      )
  ),
  'designerOutcomeUnknown', (
    SELECT count(*) FROM public.ai_designer_turns WHERE state = 'outcome_unknown'
  ),
  'designerGenerationIntentsPending', (
    SELECT count(*) FROM designer_generation.intents WHERE state = 'pending'
  ),
  'creativeSubmissionsPrepared', (
    SELECT count(*) FROM public.ai_agent_submissions WHERE state = 'prepared'
  ),
  'creativeSubmissionsDispatching', (
    SELECT count(*) FROM public.ai_agent_submissions WHERE state = 'dispatching'
  ),
  'creativeSubmissionsOutcomeUnknown', (
    SELECT count(*) FROM public.ai_agent_submissions WHERE state = 'outcome_unknown'
  ),
  'displaySubmissionsPrepared', (
    SELECT count(*) FROM public.ai_display_agent_submissions WHERE state = 'prepared'
  ),
  'displaySubmissionsDispatching', (
    SELECT count(*) FROM public.ai_display_agent_submissions WHERE state = 'dispatching'
  ),
  'displaySubmissionsOutcomeUnknown', (
    SELECT count(*) FROM public.ai_display_agent_submissions WHERE state = 'outcome_unknown'
  ),
  'purchaseIntentsPrepared', (
    SELECT count(*) FROM public.designer_order_intents WHERE state = 'prepared'
  ),
  'generationJobsUnknownState', (
    SELECT count(*) FROM public.ai_generation_jobs
    WHERE status IS NULL OR status NOT IN (
      'queued', 'processing', 'completed', 'failed', 'cancel_requested', 'cancelled'
    )
  ),
  'engineTasksUnknownState', (
    SELECT count(*) FROM public.agent_runtime_tasks
    WHERE status IS NULL OR status NOT IN ('queued', 'running', 'completed', 'failed')
  ),
  'designerTurnsUnknownState', (
    SELECT count(*) FROM public.ai_designer_turns
    WHERE state IS NULL OR state NOT IN (
      'queued', 'running', 'completed', 'failed', 'outcome_unknown'
    )
  ),
  'designerGenerationIntentsUnknownState', (
    SELECT count(*) FROM designer_generation.intents
    WHERE state IS NULL OR state NOT IN ('pending', 'admitted', 'rejected', 'needs_clarification')
  ),
  'creativeSubmissionsUnknownState', (
    SELECT count(*) FROM public.ai_agent_submissions
    WHERE state IS NULL OR state NOT IN ('prepared', 'dispatching', 'outcome_unknown', 'bound')
  ),
  'displaySubmissionsUnknownState', (
    SELECT count(*) FROM public.ai_display_agent_submissions
    WHERE state IS NULL OR state NOT IN ('prepared', 'dispatching', 'outcome_unknown', 'bound')
  ),
  'purchaseIntentsUnknownState', (
    SELECT count(*) FROM public.designer_order_intents
    WHERE state IS NULL OR state NOT IN ('prepared', 'resolved', 'expired')
  )
);
