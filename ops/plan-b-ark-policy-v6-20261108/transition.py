"""Plan B database step: one transaction that moves the Agent's Ark image/vision calls from policy v3 to v6.

Pure: builds the SQL text from strictly validated values; the controller executes it through Codex's network-less
database helper (psql -qAt, ON_ERROR_STOP) while the service is stopped. It prints exactly one JSON line.

The transaction refuses unless the database is exactly as the preflight read it: schema head 0148; the old allowance
carries the v3 digest and is not revoked; the new allowance id is unused; exactly the image and vision bindings point at
the old allowance with v3; no model call of a task that can still run is unresolved; no AI job is queued or running. It then provisions the new
allowance exactly like `app.models.allowance_cli apply` (allowance row + provision row with the canonical v6 manifest and
plan digest), repoints the two bindings and records a platform audit event like Codex's AI activation.
"""
import json
import re

SCHEMA_HEAD = '0148_display_payload_erasure_candidate'
_ID = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$')
_SHA = re.compile(r'^[0-9a-f]{64}$')
_EXPIRY = re.compile(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$')
_OPERATION = re.compile(r'^[a-z0-9][a-z0-9-]{0,80}$')
TAG = '$plan_b_v6$'


def require(ok, code='PLAN_B_TRANSITION_INPUT_INVALID'):
    if ok is not True:
        raise ValueError(code)


def canonical(value):
    """Same as app.models.invocations.canonical (the engine's digest input)."""
    return json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False)


def build(*, operation, old_id, new_id, old_policy, new_policy, plan_sha256, manifest, image_limit, vision_limit, expires_at):
    require(type(operation) is str and _OPERATION.fullmatch(operation) is not None)
    require(all(type(v) is str and _ID.fullmatch(v) is not None for v in (old_id, new_id)) and old_id != new_id)
    require(all(type(v) is str and _SHA.fullmatch(v) is not None for v in (old_policy, new_policy, plan_sha256)) and old_policy != new_policy)
    require(type(image_limit) is int and type(vision_limit) is int and 0 <= image_limit <= 10000 and 0 <= vision_limit <= 10000
            and image_limit + vision_limit > 0)
    require(type(expires_at) is str and _EXPIRY.fullmatch(expires_at) is not None)
    require(type(manifest) is dict and manifest.get('allowance_id') == new_id and manifest.get('version') == 6
            and manifest.get('image_limit') == image_limit and manifest.get('vision_limit') == vision_limit
            and manifest.get('expires_at') == expires_at)
    text = canonical(manifest)
    require(TAG not in text and len(text.encode()) <= 65536)
    before = canonical(dict(scope=old_id, policySha256=old_policy, capabilities=['image', 'vision']))
    after = canonical(dict(scope=new_id, policySha256=new_policy, capabilities=['image', 'vision']))
    metadata = canonical(dict(operation=operation, planSha256=plan_sha256, policyVersion=dict(before=3, after=6), actorKind='maintenance',
                              userDecision='2026-11-08 agent Ark policy v6 (wearable display, vehicle film)'))
    for value in (before, after, metadata):
        require(TAG not in value)
    q = lambda value: TAG + value + TAG
    return f"""begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
lock table public.agent_model_allowances, ai_operations.bindings in share row exclusive mode;
do {TAG.replace('plan_b_v6', 'checks')}
begin
  if (select max(id) from public.app_schema_migrations) is distinct from {q(SCHEMA_HEAD)} then raise exception 'PLAN_B_SCHEMA_CHANGED'; end if;
  if not exists (select 1 from public.agent_model_allowances where id={q(old_id)} and policy_sha256={q(old_policy)} and not revoked)
    then raise exception 'PLAN_B_OLD_ALLOWANCE_CHANGED'; end if;
  if exists (select 1 from public.agent_model_allowances where id={q(new_id)}) then raise exception 'PLAN_B_NEW_ALLOWANCE_EXISTS'; end if;
  if to_regclass('public.agent_model_allowance_provisions') is not null then
    execute 'select 1 from public.agent_model_allowance_provisions where allowance_id=$1' using {q(new_id)};
    if found then raise exception 'PLAN_B_NEW_ALLOWANCE_EXISTS'; end if;
  end if;
  if (select count(*) from ai_operations.bindings where capability in ('image','vision') and scope={q(old_id)} and policy_sha256={q(old_policy)}) <> 2
    then raise exception 'PLAN_B_BINDINGS_CHANGED'; end if;
  -- A call without receipt matters only while its task can still run: completed/failed tasks are immutable
  -- (agent_runtime_task_guard), so their unresolved calls can never resume. A missing task counts as active.
  if exists (select 1 from public.agent_model_invocations i where i.receipt is null and not exists (
      select 1 from public.agent_runtime_tasks t where t.id=i.task_id and t.status in ('completed','failed')))
    then raise exception 'PLAN_B_MODEL_CALL_UNRESOLVED'; end if;
  if exists (select 1 from public.ai_generation_jobs where status in ('queued','processing','cancel_requested')) then raise exception 'PLAN_B_AI_JOBS_ACTIVE'; end if;
end {TAG.replace('plan_b_v6', 'checks')};
insert into public.agent_model_allowances (id,policy_sha256,image_limit,vision_limit,expires_at)
  values ({q(new_id)},{q(new_policy)},{image_limit},{vision_limit},{q(expires_at)}::timestamptz);
-- The provision record of allowance_cli (engine migration 0006) exists only where that tool was installed; the live
-- database's v3 allowance was provisioned without it. Record it when the table exists.
do {TAG.replace('plan_b_v6', 'provision')}
begin
  if to_regclass('public.agent_model_allowance_provisions') is not null then
    execute 'insert into public.agent_model_allowance_provisions (allowance_id,plan_sha256,manifest) values ($1,$2,$3::jsonb)'
      using {q(new_id)}, {q(plan_sha256)}, {q(text)};
  end if;
end {TAG.replace('plan_b_v6', 'provision')};
update ai_operations.bindings set scope={q(new_id)}, policy_sha256={q(new_policy)}
  where capability in ('image','vision') and scope={q(old_id)} and policy_sha256={q(old_policy)};
do {TAG.replace('plan_b_v6', 'verify')}
begin
  if (select count(*) from ai_operations.bindings where capability in ('image','vision') and scope={q(new_id)} and policy_sha256={q(new_policy)}) <> 2
    then raise exception 'PLAN_B_REBIND_INCOMPLETE'; end if;
end {TAG.replace('plan_b_v6', 'verify')};
insert into platform_admin_audit_events (actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
  values (null,'maintenance.ai.activate','ai.operations.policy-transitioned','ai_operations',{q(new_id)},{q('plan-b-policy-v6:' + operation)},
    'Agent Ark policy v3 to v6',{q(before)}::jsonb,{q(after)}::jsonb,{q(metadata)}::jsonb);
select json_build_object('status','plan-b-policy-transition-committed','allowance',{q(new_id)},'policySha256',{q(new_policy)},
  'reboundCapabilities',(select json_agg(capability order by capability) from ai_operations.bindings where scope={q(new_id)}),
  'previousAllowanceKept',(select not revoked from public.agent_model_allowances where id={q(old_id)}),
  'provisionRecorded',to_regclass('public.agent_model_allowance_provisions') is not null)::text;
commit;
"""


def build_reverse(*, operation, old_id, new_id, old_policy, new_policy):
    """Undo build() exactly, only while the new allowance was never used: v7 failed before any model call, so review33 v6
    (policy v3) can run again with its bindings. Refuses (nothing changed) once any call or reservation used the new pair;
    the call ledgers are immutable and such a state is left for review."""
    require(type(operation) is str and _OPERATION.fullmatch(operation) is not None)
    require(all(type(v) is str and _ID.fullmatch(v) is not None for v in (old_id, new_id)) and old_id != new_id)
    require(all(type(v) is str and _SHA.fullmatch(v) is not None for v in (old_policy, new_policy)) and old_policy != new_policy)
    before = canonical(dict(scope=new_id, policySha256=new_policy, capabilities=['image', 'vision']))
    after = canonical(dict(scope=old_id, policySha256=old_policy, capabilities=['image', 'vision']))
    metadata = canonical(dict(operation=operation, policyVersion=dict(before=6, after=3), actorKind='maintenance', reason='plan-b-v7-start-failed'))
    q = lambda value: TAG + value + TAG
    return f"""begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
lock table public.agent_model_allowances, ai_operations.bindings, ai_operations.calls, public.agent_model_invocations in share row exclusive mode;
do {TAG.replace('plan_b_v6', 'checks')}
begin
  if (select max(id) from public.app_schema_migrations) is distinct from {q(SCHEMA_HEAD)} then raise exception 'PLAN_B_SCHEMA_CHANGED'; end if;
  if not exists (select 1 from public.agent_model_allowances where id={q(old_id)} and policy_sha256={q(old_policy)} and not revoked)
    then raise exception 'PLAN_B_OLD_ALLOWANCE_CHANGED'; end if;
  if not exists (select 1 from public.agent_model_allowances where id={q(new_id)} and policy_sha256={q(new_policy)} and not revoked)
    then raise exception 'PLAN_B_NEW_ALLOWANCE_CHANGED'; end if;
  if (select count(*) from ai_operations.bindings where capability in ('image','vision') and scope={q(new_id)} and policy_sha256={q(new_policy)}) <> 2
    then raise exception 'PLAN_B_BINDINGS_CHANGED'; end if;
  if exists (select 1 from public.agent_model_invocations where allowance_id={q(new_id)})
    or exists (select 1 from ai_operations.calls where scope={q(new_id)})
    then raise exception 'PLAN_B_NEW_ALLOWANCE_USED'; end if;
end {TAG.replace('plan_b_v6', 'checks')};
update ai_operations.bindings set scope={q(old_id)}, policy_sha256={q(old_policy)}
  where capability in ('image','vision') and scope={q(new_id)} and policy_sha256={q(new_policy)};
do {TAG.replace('plan_b_v6', 'provision')}
begin
  if to_regclass('public.agent_model_allowance_provisions') is not null then
    execute 'delete from public.agent_model_allowance_provisions where allowance_id=$1' using {q(new_id)};
  end if;
end {TAG.replace('plan_b_v6', 'provision')};
delete from public.agent_model_allowances where id={q(new_id)};
do {TAG.replace('plan_b_v6', 'verify')}
begin
  if (select count(*) from ai_operations.bindings where capability in ('image','vision') and scope={q(old_id)} and policy_sha256={q(old_policy)}) <> 2
    or exists (select 1 from public.agent_model_allowances where id={q(new_id)})
    then raise exception 'PLAN_B_REVERSE_INCOMPLETE'; end if;
end {TAG.replace('plan_b_v6', 'verify')};
insert into platform_admin_audit_events (actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata)
  values (null,'maintenance.ai.activate','ai.operations.policy-reverted','ai_operations',{q(old_id)},{q('plan-b-policy-v6-revert:' + operation)},
    'Agent Ark policy v6 to v3 (v7 start failed before any model call)',{q(before)}::jsonb,{q(after)}::jsonb,{q(metadata)}::jsonb);
select json_build_object('status','plan-b-policy-transition-reverted','allowance',{q(old_id)},'policySha256',{q(old_policy)},
  'reboundCapabilities',(select json_agg(capability order by capability) from ai_operations.bindings where scope={q(old_id)}))::text;
commit;
"""
