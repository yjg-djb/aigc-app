-- Atomic policy enforcement for comment creation and AI generation admission.
-- AI provider calls remain outside database transactions; this migration binds
-- the accepted policy snapshot, privacy-minimized safety event, queued job and
-- credit reservation to one commit.

alter table public.content_comments
  add column if not exists policy_decision text,
  add column if not exists policy_rule_ids uuid[] not null default '{}'::uuid[],
  add column if not exists policy_version text,
  add column if not exists policy_matched_count integer not null default 0,
  add column if not exists policy_rule_ids_truncated boolean not null default false;

alter table public.content_comments
  drop constraint if exists content_comments_policy_summary_v2_check,
  add constraint content_comments_policy_summary_v2_check check (
    policy_version is null or (
      policy_decision in ('allow','monitor','review')
      and policy_version ~ '^[0-9a-f]{32}$'
      and policy_matched_count>=0
      and (
        (not policy_rule_ids_truncated
          and policy_matched_count=cardinality(policy_rule_ids))
        or (policy_rule_ids_truncated and cardinality(policy_rule_ids)=100
          and policy_matched_count>cardinality(policy_rule_ids))
      )
    )
  ) not valid;

alter table public.content_comments
  validate constraint content_comments_policy_summary_v2_check;

create or replace function public.assert_sensitive_policy_snapshot_match_v3(
  p_scope text,
  p_normalized_text text,
  p_expected_decision text,
  p_expected_rule_ids uuid[],
  p_expected_matched_count integer,
  p_expected_rule_ids_truncated boolean,
  p_expected_policy_version text
) returns table(
  decision text,
  rule_ids uuid[],
  matched_count bigint,
  rule_ids_truncated boolean,
  policy_version text
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_assessment record;
begin
  perform pg_catalog.pg_advisory_xact_lock_shared(
    pg_catalog.hashtextextended('policy-enforcement-v2',0)
  );
  select evaluation.* into v_assessment
  from public.evaluate_sensitive_policy_v1(p_scope,p_normalized_text) evaluation;
  if v_assessment.policy_version is distinct from p_expected_policy_version
    or v_assessment.decision is distinct from p_expected_decision
    or v_assessment.rule_ids is distinct from coalesce(p_expected_rule_ids,'{}'::uuid[])
    or v_assessment.matched_count is distinct from p_expected_matched_count::bigint
    or v_assessment.rule_ids_truncated is distinct from p_expected_rule_ids_truncated then
    raise exception using errcode='40001',message='POLICY_SNAPSHOT_CHANGED';
  end if;
  return query select
    v_assessment.decision::text,v_assessment.rule_ids::uuid[],
    v_assessment.matched_count::bigint,v_assessment.rule_ids_truncated::boolean,
    v_assessment.policy_version::text;
end;
$$;

create or replace function public.create_content_comment_idempotent_v2(
  p_creation_id uuid,
  p_user_id uuid,
  p_parent_id uuid,
  p_body text,
  p_normalized_policy_text text,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_policy_matched_count integer,
  p_policy_rule_ids_truncated boolean,
  p_policy_version text,
  p_request_fingerprint text,
  p_source_event_key text
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_existing public.content_interaction_events%rowtype;
  v_creation public.creation_projects%rowtype;
  v_parent public.content_comments%rowtype;
  v_policy record;
  v_recipient_id uuid;
  v_comment_id uuid := gen_random_uuid();
  v_body text := left(btrim(coalesce(p_body,'')),1000);
  v_moderation_status text;
begin
  if p_creation_id is null or p_user_id is null
    or char_length(v_body) not between 1 and 1000
    or p_request_fingerprint !~ '^[0-9a-f]{64}$'
    or char_length(btrim(coalesce(p_source_event_key,''))) not between 8 and 200 then
    raise exception using errcode='22023',message='CONTENT_COMMENT_INVALID';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_source_event_key,0)
  );
  select event.* into v_existing
  from public.content_interaction_events event
  where event.source_event_key=p_source_event_key;
  if found then
    if v_existing.user_id is distinct from p_user_id
      or v_existing.creation_id is distinct from p_creation_id
      or v_existing.action<>'comment'
      or v_existing.request_fingerprint is distinct from p_request_fingerprint then
      raise exception using errcode='P0001',message='CONTENT_INTERACTION_IDEMPOTENCY_CONFLICT';
    end if;
    return (v_existing.metadata->>'comment_id')::uuid;
  end if;

  select assessment.* into v_policy
  from public.assert_sensitive_policy_snapshot_v2(
    'content',p_normalized_policy_text,p_policy_decision,
    coalesce(p_policy_rule_ids,'{}'::uuid[]),p_policy_matched_count,
    p_policy_rule_ids_truncated,p_policy_version
  ) assessment;
  v_moderation_status:=case when v_policy.decision='review' then 'reviewing' else 'active' end;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('content-comment-rate:' || p_user_id::text,0)
  );
  if (
    select count(*)>=12 from public.content_interaction_events event
    where event.user_id=p_user_id and event.action='comment'
      and event.created_at>=pg_catalog.now()-interval '1 minute'
  ) then
    raise exception using errcode='P0001',message='CONTENT_COMMENT_RATE_LIMITED';
  end if;

  select creation.* into v_creation
  from public.creation_projects creation
  where creation.id=p_creation_id for key share;
  if not found or v_creation.publication_status<>'published'
    or v_creation.moderation_status<>'active' then
    raise exception using errcode='P0001',message='CONTENT_INTERACTION_NOT_AVAILABLE';
  end if;
  if p_parent_id is not null then
    select comment.* into v_parent
    from public.content_comments comment
    where comment.id=p_parent_id and comment.creation_id=p_creation_id
      and comment.status='published' and comment.moderation_status='active'
    for key share;
    if not found then
      raise exception using errcode='P0001',message='CONTENT_COMMENT_PARENT_NOT_FOUND';
    end if;
  end if;

  insert into public.content_comments(
    id,creation_id,user_id,parent_id,body,moderation_status,source_event_key,
    policy_decision,policy_rule_ids,policy_version,policy_matched_count,
    policy_rule_ids_truncated
  ) values (
    v_comment_id,p_creation_id,p_user_id,p_parent_id,v_body,
    v_moderation_status,p_source_event_key,v_policy.decision,v_policy.rule_ids,
    v_policy.policy_version,v_policy.matched_count::integer,
    v_policy.rule_ids_truncated
  );
  insert into public.content_interaction_events(
    user_id,creation_id,action,request_fingerprint,source_event_key,metadata
  ) values (
    p_user_id,p_creation_id,'comment',p_request_fingerprint,p_source_event_key,
    jsonb_build_object(
      'comment_id',v_comment_id,'parent_id',p_parent_id,
      'moderation_status',v_moderation_status,
      'policy_version',v_policy.policy_version,
      'policy_matched_count',v_policy.matched_count,
      'policy_rule_ids_truncated',v_policy.rule_ids_truncated
    )
  );
  if v_moderation_status='active' then
    v_recipient_id:=coalesce(v_parent.user_id,v_creation.user_id);
    perform public.enqueue_interaction_notification(
      v_recipient_id,p_user_id,
      case when p_parent_id is null then 'comment' else 'reply' end,
      p_creation_id,v_comment_id,
      'notify:' || encode(extensions.digest(p_source_event_key,'sha256'),'hex')
    );
  end if;
  return v_comment_id;
end;
$$;

create or replace function public.validate_atomic_ai_safety_event_v3(
  p_safety_event jsonb,
  p_request_id uuid,
  p_user_id uuid,
  p_stage text,
  p_deployment_scope text,
  p_expected_policy_version text,
  p_expected_matched_count integer,
  p_expected_rule_ids_truncated boolean
) returns uuid
language plpgsql
immutable
security invoker
set search_path = ''
as $$
declare
  v_event_id uuid;
begin
  if jsonb_typeof(coalesce(p_safety_event,'null'::jsonb))<>'object'
    or p_safety_event-array[
      'id','request_id','user_id','request_type','stage','decision',
      'enforcement_mode','deployment_scope','policy_version','categories',
      'rule_ids','input_fingerprint','metadata'
    ]::text[]<>'{}'::jsonb
    or jsonb_typeof(coalesce(p_safety_event->'categories','null'::jsonb))<>'array'
    or jsonb_typeof(coalesce(p_safety_event->'rule_ids','null'::jsonb))<>'array'
    or jsonb_typeof(coalesce(p_safety_event->'metadata','null'::jsonb))<>'object'
    or p_safety_event->'metadata'-array[
      'textLength','hasReferenceImage','historyItems','productType',
      'sensitivePolicyVersion','sensitiveMatchedCount',
      'sensitiveRuleIdsTruncated'
    ]::text[]<>'{}'::jsonb then
    raise exception using errcode='22023',message='AI_SAFETY_EVENT_INVALID';
  end if;
  begin
    v_event_id:=(p_safety_event->>'id')::uuid;
  exception when others then
    raise exception using errcode='22023',message='AI_SAFETY_EVENT_INVALID';
  end;
  if v_event_id is null
    or (p_safety_event->>'request_id')::uuid is distinct from p_request_id
    or (p_safety_event->>'user_id')::uuid is distinct from p_user_id
    or p_safety_event->>'stage' is distinct from p_stage
    or p_safety_event->>'deployment_scope' is distinct from p_deployment_scope
    or p_safety_event->>'request_type' !~ '^[a-z][a-z0-9_]{0,63}$'
    or p_safety_event->>'decision' not in ('allow','review','block')
    or p_safety_event->>'enforcement_mode' not in ('enforce','monitor')
    or (p_safety_event->>'enforcement_mode'='enforce'
      and p_safety_event->>'decision'<>'allow')
    or char_length(coalesce(p_safety_event->>'policy_version','')) not between 1 and 80
    or p_safety_event->>'input_fingerprint' !~ '^[0-9a-f]{64}$'
    or jsonb_array_length(p_safety_event->'categories')>32
    or jsonb_array_length(p_safety_event->'rule_ids')>200
    or exists (
      select 1 from jsonb_array_elements(p_safety_event->'categories') as category(value)
      where jsonb_typeof(category.value)<>'string'
    )
    or exists (
      select 1 from jsonb_array_elements(p_safety_event->'rule_ids') as rule(value)
      where jsonb_typeof(rule.value)<>'string'
    )
    or exists (
      select 1 from jsonb_array_elements_text(p_safety_event->'categories') as category(value)
      where char_length(category.value) not between 1 and 80
    )
    or exists (
      select 1 from jsonb_array_elements_text(p_safety_event->'rule_ids') as rule(value)
      where char_length(rule.value) not between 1 and 120
    )
    or p_safety_event->'metadata'->>'sensitivePolicyVersion'
      is distinct from p_expected_policy_version
    or (p_safety_event->'metadata'->>'sensitiveMatchedCount')::integer
      is distinct from p_expected_matched_count
    or (p_safety_event->'metadata'->>'sensitiveRuleIdsTruncated')::boolean
      is distinct from p_expected_rule_ids_truncated
    or coalesce((p_safety_event->'metadata'->>'textLength')::integer,-1)
      not between 0 and 32768
    or coalesce((p_safety_event->'metadata'->>'historyItems')::integer,-1)
      not between 0 and 8
    or char_length(coalesce(p_safety_event->'metadata'->>'productType',''))>80
    or jsonb_typeof(p_safety_event->'metadata'->'hasReferenceImage') is distinct from 'boolean' then
    raise exception using errcode='22023',message='AI_SAFETY_EVENT_INVALID';
  end if;
  return v_event_id;
exception when invalid_text_representation or numeric_value_out_of_range then
  raise exception using errcode='22023',message='AI_SAFETY_EVENT_INVALID';
end;
$$;

create or replace function public.insert_atomic_ai_safety_event_v3(
  p_safety_event jsonb,
  p_event_id uuid
) returns void
language sql
volatile
security invoker
set search_path = ''
as $$
  insert into public.ai_content_safety_events(
    id,request_id,user_id,request_type,stage,decision,enforcement_mode,
    deployment_scope,policy_version,categories,rule_ids,input_fingerprint,metadata
  ) values (
    p_event_id,(p_safety_event->>'request_id')::uuid,
    (p_safety_event->>'user_id')::uuid,p_safety_event->>'request_type',
    p_safety_event->>'stage',p_safety_event->>'decision',
    p_safety_event->>'enforcement_mode',p_safety_event->>'deployment_scope',
    p_safety_event->>'policy_version',
    array(select value from jsonb_array_elements_text(p_safety_event->'categories') as category(value)),
    array(select value from jsonb_array_elements_text(p_safety_event->'rule_ids') as rule(value)),
    p_safety_event->>'input_fingerprint',p_safety_event->'metadata'
  );
$$;

create or replace function public.get_ai_generation_admission_replay_v3(
  p_generation_id uuid,
  p_user_id uuid,
  p_stage text,
  p_input_fingerprint text
) returns setof public.generation_jobs
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_existing_fingerprint text;
begin
  if p_generation_id is null or p_user_id is null
    or p_stage not in ('preflight','retry')
    or p_input_fingerprint !~ '^[0-9a-f]{64}$' then
    raise exception using errcode='22023',message='AI_ADMISSION_REPLAY_INVALID';
  end if;
  select job.* into v_job from public.generation_jobs job
  where job.id=p_generation_id and job.user_id=p_user_id;
  if not found then return; end if;

  select event.input_fingerprint into v_existing_fingerprint
  from public.ai_content_safety_events event
  where event.request_id=p_generation_id and event.user_id=p_user_id
    and event.stage=p_stage
  order by event.created_at desc,event.id desc limit 1;
  if p_stage='preflight' then
    if v_existing_fingerprint is distinct from p_input_fingerprint then
      raise exception using errcode='P0001',message='AI_ADMISSION_IDEMPOTENCY_CONFLICT';
    end if;
    return next v_job;
    return;
  end if;
  if v_job.status in ('queued','processing','cancel_requested') then
    if v_existing_fingerprint is null then return; end if;
    if v_existing_fingerprint is distinct from p_input_fingerprint then
      raise exception using errcode='P0001',message='AI_ADMISSION_IDEMPOTENCY_CONFLICT';
    end if;
    return next v_job;
  end if;
end;
$$;

create or replace function public.admit_new_ai_generation_job_v3(
  p_job jsonb,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer,
  p_expected_price_version text,
  p_normalized_policy_text text,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_policy_matched_count integer,
  p_policy_rule_ids_truncated boolean,
  p_policy_version text,
  p_safety_event jsonb
) returns setof public.generation_jobs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_generation_id uuid;
  v_user_id uuid;
  v_scope text;
  v_event_id uuid;
  v_existing_fingerprint text;
begin
  begin
    v_generation_id:=(p_job->>'id')::uuid;
    v_user_id:=(p_job->>'user_id')::uuid;
  exception when others then
    raise exception using errcode='22023',message='AI_ADMISSION_INVALID_ARGUMENT';
  end;
  v_scope:=lower(btrim(coalesce(nullif(p_job->>'deployment_scope',''),'preview')));
  if v_generation_id is null or v_user_id is null then
    raise exception using errcode='22023',message='AI_ADMISSION_INVALID_ARGUMENT';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ai-generation:' || v_generation_id::text,0)
  );
  select job.* into v_job from public.generation_jobs job
  where job.id=v_generation_id;
  if found then
    select event.input_fingerprint into v_existing_fingerprint
    from public.ai_content_safety_events event
    where event.request_id=v_generation_id and event.user_id=v_user_id
      and event.stage='preflight'
    order by event.created_at desc,event.id desc limit 1;
    if v_job.user_id is distinct from v_user_id
      or v_job.deployment_scope is distinct from v_scope
      or v_existing_fingerprint is distinct from p_safety_event->>'input_fingerprint' then
      raise exception using errcode='P0001',message='AI_ADMISSION_IDEMPOTENCY_CONFLICT';
    end if;
    return next v_job;
    return;
  end if;

  perform public.assert_sensitive_policy_snapshot_match_v3(
    'ai',p_normalized_policy_text,p_policy_decision,
    coalesce(p_policy_rule_ids,'{}'::uuid[]),p_policy_matched_count,
    p_policy_rule_ids_truncated,p_policy_version
  );
  v_event_id:=public.validate_atomic_ai_safety_event_v3(
    p_safety_event,v_generation_id,v_user_id,'preflight',v_scope,
    p_policy_version,p_policy_matched_count,p_policy_rule_ids_truncated
  );
  perform public.insert_atomic_ai_safety_event_v3(p_safety_event,v_event_id);
  return query select * from public.admit_new_ai_generation_job_v2(
    p_job,p_daily_limit,p_active_limit,p_min_interval_ms,p_expected_price_version
  );
end;
$$;

create or replace function public.admit_retry_ai_generation_job_v3(
  p_generation_id uuid,
  p_user_id uuid,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer,
  p_expected_price_version text,
  p_normalized_policy_text text,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_policy_matched_count integer,
  p_policy_rule_ids_truncated boolean,
  p_policy_version text,
  p_safety_event jsonb
) returns setof public.generation_jobs
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_job public.generation_jobs%rowtype;
  v_event_id uuid;
  v_existing_fingerprint text;
begin
  if p_generation_id is null or p_user_id is null then
    raise exception using errcode='22023',message='AI_ADMISSION_INVALID_ARGUMENT';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ai-generation:' || p_generation_id::text,0)
  );
  select job.* into v_job from public.generation_jobs job
  where job.id=p_generation_id and job.user_id=p_user_id for update;
  if found and v_job.status in ('queued','processing','cancel_requested') then
    select event.input_fingerprint into v_existing_fingerprint
    from public.ai_content_safety_events event
    where event.request_id=p_generation_id and event.user_id=p_user_id
      and event.stage='retry'
    order by event.created_at desc,event.id desc limit 1;
    if v_existing_fingerprint is distinct from p_safety_event->>'input_fingerprint' then
      raise exception using errcode='P0001',message='AI_ADMISSION_IDEMPOTENCY_CONFLICT';
    end if;
    return next v_job;
    return;
  end if;
  if not found then
    raise exception using errcode='P0001',message='AI_RETRY_NOT_ALLOWED';
  end if;

  perform public.assert_sensitive_policy_snapshot_match_v3(
    'ai',p_normalized_policy_text,p_policy_decision,
    coalesce(p_policy_rule_ids,'{}'::uuid[]),p_policy_matched_count,
    p_policy_rule_ids_truncated,p_policy_version
  );
  v_event_id:=public.validate_atomic_ai_safety_event_v3(
    p_safety_event,p_generation_id,p_user_id,'retry',
    coalesce(v_job.deployment_scope,'preview'),p_policy_version,
    p_policy_matched_count,p_policy_rule_ids_truncated
  );
  perform public.insert_atomic_ai_safety_event_v3(p_safety_event,v_event_id);
  return query select * from public.admit_retry_ai_generation_job_v2(
    p_generation_id,p_user_id,p_daily_limit,p_active_limit,
    p_min_interval_ms,p_expected_price_version
  );
end;
$$;

create or replace function public.retry_ai_generation_from_task_idempotent_v2(
  p_task_id uuid,
  p_actor_id uuid,
  p_reason text,
  p_source_event_key text,
  p_daily_limit integer,
  p_active_limit integer,
  p_min_interval_ms integer,
  p_expected_price_version text,
  p_normalized_policy_text text,
  p_policy_decision text,
  p_policy_rule_ids uuid[],
  p_policy_matched_count integer,
  p_policy_rule_ids_truncated boolean,
  p_policy_version text,
  p_safety_event jsonb
) returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_task public.ai_manual_tasks%rowtype;
  v_existing public.ai_operations_events%rowtype;
  v_job public.generation_jobs%rowtype;
begin
  if p_actor_id is null
    or char_length(pg_catalog.btrim(coalesce(p_reason,'')))<4
    or char_length(pg_catalog.btrim(coalesce(p_source_event_key,'')))<8 then
    raise exception using errcode='22023',message='AI_MANUAL_TASK_INVALID_ARGUMENT';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_source_event_key,0)
  );
  select event.* into v_existing
  from public.ai_operations_events event
  where event.source_event_key=p_source_event_key;
  if found then
    if v_existing.task_id is distinct from p_task_id
      or v_existing.action<>'retry_generation' then
      raise exception using errcode='P0001',message='AI_MANUAL_TASK_IDEMPOTENCY_CONFLICT';
    end if;
    return p_task_id;
  end if;

  select task.* into v_task
  from public.ai_manual_tasks task
  where task.id=p_task_id for update;
  if not found or v_task.task_type<>'generation_failure'
    or v_task.generation_id is null then
    raise exception using errcode='P0002',message='AI_RETRY_TASK_NOT_FOUND';
  end if;
  if v_task.status not in ('open','in_progress') then
    raise exception using errcode='40001',message='AI_MANUAL_TASK_STATE_CHANGED';
  end if;

  select job.* into v_job
  from public.generation_jobs job
  where job.id=v_task.generation_id for update;
  if not found or v_job.status<>'failed' or v_job.user_id is null then
    raise exception using errcode='40001',message='AI_GENERATION_RETRY_STATE_CHANGED';
  end if;

  perform 1 from public.admit_retry_ai_generation_job_v3(
    v_job.id,v_job.user_id,p_daily_limit,p_active_limit,p_min_interval_ms,
    p_expected_price_version,p_normalized_policy_text,p_policy_decision,
    coalesce(p_policy_rule_ids,'{}'::uuid[]),p_policy_matched_count,
    p_policy_rule_ids_truncated,p_policy_version,p_safety_event
  );
  update public.ai_manual_tasks set
    status='resolved',assigned_to=coalesce(assigned_to,p_actor_id),
    resolution=pg_catalog.btrim(p_reason),resolved_at=pg_catalog.now(),
    updated_at=pg_catalog.now()
  where id=p_task_id;
  insert into public.ai_operations_events(
    task_id,deployment_scope,actor_id,action,from_status,to_status,
    reason,source_event_key,metadata
  ) values (
    p_task_id,v_task.deployment_scope,p_actor_id,'retry_generation',
    v_task.status,'resolved',pg_catalog.btrim(p_reason),p_source_event_key,
    pg_catalog.jsonb_build_object(
      'generationId',v_job.id,'attemptCount',v_job.attempt_count + 1,
      'policyVersion',p_policy_version
    )
  );
  insert into public.platform_admin_audit_events(
    actor_id,permission,action,resource_type,resource_id,source_event_key,
    reason,before_state,after_state,metadata
  ) values (
    p_actor_id,'platform.ai.manage','ai.task.retry_generation',
    'generation_job',v_job.id::text,p_source_event_key || ':audit',
    pg_catalog.btrim(p_reason),
    pg_catalog.jsonb_build_object(
      'status',v_job.status,'attemptCount',v_job.attempt_count
    ),
    pg_catalog.jsonb_build_object(
      'status','queued','attemptCount',v_job.attempt_count + 1
    ),
    pg_catalog.jsonb_build_object(
      'taskId',p_task_id,'deploymentScope',v_task.deployment_scope,
      'policyVersion',p_policy_version
    )
  );
  return p_task_id;
end;
$$;

revoke all on function
  public.assert_sensitive_policy_snapshot_match_v3(text,text,text,uuid[],integer,boolean,text),
  public.create_content_comment_idempotent_v2(uuid,uuid,uuid,text,text,text,uuid[],integer,boolean,text,text,text),
  public.validate_atomic_ai_safety_event_v3(jsonb,uuid,uuid,text,text,text,integer,boolean),
  public.insert_atomic_ai_safety_event_v3(jsonb,uuid),
  public.get_ai_generation_admission_replay_v3(uuid,uuid,text,text),
  public.admit_new_ai_generation_job_v3(jsonb,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb),
  public.admit_retry_ai_generation_job_v3(uuid,uuid,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb),
  public.retry_ai_generation_from_task_idempotent_v2(uuid,uuid,text,text,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)
from public,anon,authenticated,service_role;

revoke execute on function
  public.retry_ai_generation_from_task_idempotent(uuid,uuid,text,text,integer,integer,integer)
from service_role;

grant execute on function
  public.assert_sensitive_policy_snapshot_match_v3(text,text,text,uuid[],integer,boolean,text),
  public.create_content_comment_idempotent_v2(uuid,uuid,uuid,text,text,text,uuid[],integer,boolean,text,text,text),
  public.validate_atomic_ai_safety_event_v3(jsonb,uuid,uuid,text,text,text,integer,boolean),
  public.insert_atomic_ai_safety_event_v3(jsonb,uuid),
  public.get_ai_generation_admission_replay_v3(uuid,uuid,text,text),
  public.admit_new_ai_generation_job_v3(jsonb,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb),
  public.admit_retry_ai_generation_job_v3(uuid,uuid,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb),
  public.retry_ai_generation_from_task_idempotent_v2(uuid,uuid,text,text,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb)
to service_role;

comment on function public.create_content_comment_idempotent_v2(uuid,uuid,uuid,text,text,text,uuid[],integer,boolean,text,text,text) is
  'Creates a comment, policy summary, interaction event and notification under one current policy snapshot.';
comment on function public.admit_new_ai_generation_job_v3(jsonb,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb) is
  'Atomically stores the accepted safety summary, generation job, admission, credit reservation and ledger entry; raw policy text is transient.';
comment on function public.admit_retry_ai_generation_job_v3(uuid,uuid,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb) is
  'Atomically stores retry safety evidence and re-reserves generation credits under one current policy snapshot.';
comment on function public.retry_ai_generation_from_task_idempotent_v2(uuid,uuid,text,text,integer,integer,integer,text,text,text,uuid[],integer,boolean,text,jsonb) is
  'Atomically re-admits a failed job and resolves its operator task with current policy, safety and billing evidence.';
