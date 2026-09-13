-- Candidate only. Install with a successor runtime; never patch historical receipts.
-- The migration owner provisions exact, short-lived grants separately. PUBLIC cannot apply.
create table ai_agent_held_guard_baselines (name text primary key, definition text not null, source_sha256 text not null);
revoke all on ai_agent_held_guard_baselines from public;
create table ai_agent_held_grants (
 generation_id uuid primary key references ai_agent_app_failures(generation_id),
 actor_id uuid not null references profiles(id), database_role name not null,
 authority_kind text not null check(authority_kind in ('admin_review','account_owner_request')),
 idempotency_key uuid not null, failure_sha256 text not null check(failure_sha256 ~ '^[a-f0-9]{64}$'),
 authorization_ref text not null check(length(authorization_ref) between 1 and 200),
 expires_at timestamptz not null, unique(actor_id,idempotency_key)
);
create table ai_agent_app_adjudications (
 generation_id uuid primary key references ai_agent_held_grants(generation_id),
 actor_id uuid not null references profiles(id), idempotency_key uuid not null,
 decision text not null check(decision='release_held_upstream_failure_v1'),
 failure_sha256 text not null, original_failure jsonb not null,
 task_id uuid not null references agent_runtime_tasks(id) on delete restrict,
 user_id uuid not null references profiles(id), credits integer not null check(credits>0),
 before_available integer not null, before_reserved integer not null, before_charged integer not null,
 after_available integer not null, after_reserved integer not null, after_charged integer not null,
 authorization_ref text not null, resolved_at timestamptz not null,
 unique(actor_id,idempotency_key),
 check(after_available=before_available+credits and after_reserved=before_reserved-credits
  and after_charged=before_charged and after_reserved>=0)
);
revoke all on ai_agent_held_grants,ai_agent_app_adjudications from public;
create function guard_agent_held_immutable() returns trigger language plpgsql as $$begin
 raise exception 'AI_HELD_IMMUTABLE';
end $$;
create trigger agent_held_baseline_immutable before update or delete on ai_agent_held_guard_baselines
 for each row execute function guard_agent_held_immutable();
create trigger agent_held_grant_immutable before update or delete on ai_agent_held_grants
 for each row execute function guard_agent_held_immutable();
create trigger agent_held_receipt_immutable before update or delete on ai_agent_app_adjudications
 for each row execute function guard_agent_held_immutable();

-- Refuse any drift in the COMPLETE original function bodies before adding narrow branches.
do $$declare body text; anchor text; item record;
begin
 for item in select * from (values
  ('guard_agent_routed_generation','a905e2c707303a2f08c70b515a9b9b4034c3f27886b4189f51f248e5d91d7e2e'),
  ('guard_display_generation_terminal','cb7ae4c5e507354f5016965cdfeff70f4bb28d66ecfbf0fb725a98e2994aba60')) x(fn,hash)
 loop
  if (select encode(sha256(convert_to(prosrc,'UTF8')),'hex') from pg_proc where oid=(item.fn||'()')::regprocedure)
   is distinct from item.hash then raise exception 'AI_HELD_GUARD_BASELINE_CHANGED'; end if;
  select pg_get_functiondef((item.fn||'()')::regprocedure) into body;
  insert into ai_agent_held_guard_baselines values(item.fn,body,item.hash);
  anchor:=case when item.fn='guard_agent_routed_generation'
   then ' if exists(select 1 from ai_agent_app_failures f where f.generation_id=OLD.id) then'
   else ' if OLD.status=''processing'' and NEW.status=''failed'' and exists(select 1 from ai_agent_app_failures f' end;
  if position(anchor in body)=0 then raise exception 'AI_HELD_GUARD_BASELINE_CHANGED'; end if;
  body:=replace(body,anchor,' if OLD.status=''processing'' and NEW.status=''failed'' and NEW.attempt_count=OLD.attempt_count
   and NEW.provider_invoked and not NEW.retryable and agent_app_has_no_delivery(OLD.id)
   and exists(select 1 from ai_agent_app_adjudications d where d.generation_id=OLD.id and d.resolved_at=NEW.completed_at)
   then return NEW; end if;
'||anchor);
  execute body;
 end loop;
end $$;

create function guard_agent_held_adjudication() returns trigger language plpgsql set timezone='UTC' as $$
declare j ai_generation_jobs%rowtype; a ai_agent_app_tasks%rowtype; f ai_agent_app_failures%rowtype;
 r ai_credit_reservations%rowtype; c ai_generation_cost_events%rowtype; b ai_credit_accounts%rowtype;
 g ai_agent_held_grants%rowtype; t agent_runtime_tasks%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||NEW.generation_id::text,0));
 select * into g from ai_agent_held_grants where generation_id=NEW.generation_id for share;
 if (g.actor_id=NEW.actor_id and g.idempotency_key=NEW.idempotency_key and g.failure_sha256=NEW.failure_sha256
  and g.database_role=session_user and g.expires_at>clock_timestamp()) is not true
 then raise exception 'AI_HELD_GRANT_REQUIRED'; end if;
 if g.authority_kind='admin_review' then
  perform 1 from profiles p join account_roles ar on ar.user_id=p.id
   where p.id=NEW.actor_id and p.account_status='active' and ar.role='admin' and ar.active for share of p,ar;
  if not found then raise exception 'AI_HELD_ADMIN_REQUIRED'; end if;
 end if;
 select user_id into NEW.user_id from ai_generation_jobs where id=NEW.generation_id;
 perform 1 from profiles where id=NEW.user_id and account_status='active' for share;
 if not found then raise exception 'AI_HELD_OWNER_INACTIVE'; end if;
 select * into j from ai_generation_jobs where id=NEW.generation_id for update;
 if g.authority_kind='account_owner_request' and g.actor_id is distinct from j.user_id
 then raise exception 'AI_HELD_OWNER_AUTHORITY_REQUIRED'; end if;
 select * into a from ai_agent_app_tasks where generation_id=j.id for update;
 select * into f from ai_agent_app_failures where generation_id=j.id for share;
 perform 1 from ai_agent_submissions where generation_id=j.id for update;
 perform 1 from ai_display_agent_submissions where generation_id=j.id for update;
 select * into t from agent_runtime_tasks where id=f.task_id for share;
 if (j.status='processing' and j.attempt_count=1 and j.provider_invoked and coalesce(j.lease_until<=clock_timestamp(),true)
  and a.user_id=j.user_id and a.scope_hash=f.scope_hash and a.undelivered_policy='hold_for_review_v1'
  and a.reason='AI_AGENT_UPSTREAM_FAILED' and f.user_id=j.user_id and f.attempt_count=1
  and f.undelivered_policy=a.undelivered_policy and f.reason='upstream_failed'
  and f.proof_json::jsonb='{"status":"failed"}'::jsonb
  and f.evidence_sha256=encode(sha256(convert_to(f.proof_json,'UTF8')),'hex')
  and encode(sha256(convert_to(to_jsonb(f)::text,'UTF8')),'hex')=NEW.failure_sha256
  and t.status='failed' and t.task_version=f.task_version and t.user_id=j.user_id and t.project_id=j.project_id
  and agent_app_has_no_delivery(j.id)) is not true then raise exception 'AI_HELD_EVIDENCE_CHANGED'; end if;
 if not (exists(select 1 from ai_agent_submissions s where a.agent='creative' and s.generation_id=j.id
   and s.user_id=j.user_id and s.state='bound' and s.task_id=f.task_id and s.scope_hash=f.scope_hash and s.request_fingerprint=f.request_fingerprint)
  or exists(select 1 from ai_display_agent_submissions s where a.agent='display' and s.generation_id=j.id
   and s.user_id=j.user_id and s.state='bound' and s.task_id=f.task_id and s.scope_hash=f.scope_hash and s.request_fingerprint=f.request_fingerprint))
 then raise exception 'AI_HELD_BINDING_CHANGED'; end if;
 if exists(select 1 from ai_private_recovery_jobs where generation_id=j.id and lease_until>clock_timestamp())
  or not exists(select 1 from pg_trigger where tgrelid='agent_runtime_tasks'::regclass
   and tgname='agent_runtime_task_guard' and tgenabled='O' and not tgisinternal)
 then raise exception 'AI_HELD_ACTIVE_OR_UNGUARDED'; end if;
 -- Existing cancellation/failure/settlement order: reservation BEFORE account.
 select * into r from ai_credit_reservations where generation_id=j.id and attempt_count=1 for update;
 select * into c from ai_generation_cost_events where generation_id=j.id and attempt_count=1 for update;
 select * into b from ai_credit_accounts where user_id=j.user_id for update;
 if (r.user_id=j.user_id and r.status='reserved' and r.settled_at is null and r.final_status is null
  and r.credits=j.estimated_credits and r.credits=f.credits and r.price_version=j.billing_price_version and r.price_version=f.price_version
  and c.user_id=j.user_id and c.status='started' and c.provider_invoked and c.finished_at is null
  and c.provider=j.provider and c.model=j.model and b.reserved_credits>=r.credits
  and b.available_credits::bigint+r.credits<=2147483647 and g.expires_at>clock_timestamp()
  and b.reserved_credits=(select coalesce(sum(credits),0) from ai_credit_reservations where user_id=j.user_id and status='reserved')
  and (select count(*)=1 from ai_credit_reservations where generation_id=j.id)
  and (select count(*)=1 from ai_generation_cost_events where generation_id=j.id)
  and exists(select 1 from ai_agent_app_prices p where p.agent=a.agent and p.scope_hash=a.scope_hash
   and p.price_version=r.price_version and p.credits=r.credits and p.provider=j.provider and p.model=j.model
   and p.undelivered_policy=a.undelivered_policy)) is not true then raise exception 'AI_HELD_LEDGER_CHANGED'; end if;
 NEW.decision:='release_held_upstream_failure_v1'; NEW.original_failure:=to_jsonb(f); NEW.task_id:=f.task_id; NEW.credits:=r.credits;
 NEW.before_available:=b.available_credits; NEW.before_reserved:=b.reserved_credits; NEW.before_charged:=b.lifetime_charged_credits;
 NEW.after_available:=b.available_credits+r.credits; NEW.after_reserved:=b.reserved_credits-r.credits; NEW.after_charged:=b.lifetime_charged_credits;
 NEW.authorization_ref:=g.authorization_ref; NEW.resolved_at:=clock_timestamp();
 return NEW;
end $$;
create trigger agent_held_validate before insert on ai_agent_app_adjudications for each row execute function guard_agent_held_adjudication();

create function settle_agent_held_adjudication() returns trigger language plpgsql as $$begin
 update ai_generation_jobs set status='failed',retryable=false,lease_owner=null,lease_until=null,
  error_code='AI_AGENT_UNDELIVERED',error_message='Agent task ended without a deliverable',completed_at=NEW.resolved_at,updated_at=NEW.resolved_at
  where id=NEW.generation_id;
 update ai_generation_cost_events set status='failed',provider_request_id=NEW.original_failure->>'task_id',
  error_code='AI_AGENT_UNDELIVERED',finished_at=NEW.resolved_at where generation_id=NEW.generation_id and attempt_count=1;
 update ai_credit_reservations set status='released',provider_invoked=true,final_status='failed',settled_at=NEW.resolved_at
  where generation_id=NEW.generation_id and attempt_count=1;
 update ai_credit_accounts set available_credits=available_credits+NEW.credits,reserved_credits=reserved_credits-NEW.credits,
  updated_at=NEW.resolved_at where user_id=NEW.user_id;
 insert into platform_admin_audit_events(actor_id,permission,action,resource_type,resource_id,source_event_key,reason,before_state,after_state,metadata,created_at)
 values(NEW.actor_id,'ai.held.adjudicate',NEW.decision,'ai_generation',NEW.generation_id::text,'ai-held:'||NEW.generation_id::text,
  NEW.authorization_ref,jsonb_build_object('available',NEW.before_available,'reserved',NEW.before_reserved,'charged',NEW.before_charged),
  jsonb_build_object('available',NEW.after_available,'reserved',NEW.after_reserved,'charged',NEW.after_charged),
  jsonb_build_object('failureSha256',NEW.failure_sha256,'idempotencyKey',NEW.idempotency_key,
   'authorityKind',(select authority_kind from ai_agent_held_grants where generation_id=NEW.generation_id)),NEW.resolved_at);
 return null;
end $$;
create trigger agent_held_settle after insert on ai_agent_app_adjudications for each row execute function settle_agent_held_adjudication();

create function check_agent_held_settlement() returns trigger language plpgsql set timezone='UTC' as $$
declare target uuid; d ai_agent_app_adjudications%rowtype;
begin
 target:=coalesce(to_jsonb(NEW)->>'generation_id',to_jsonb(OLD)->>'generation_id',to_jsonb(NEW)->>'id',to_jsonb(OLD)->>'id')::uuid;
 select * into d from ai_agent_app_adjudications where generation_id=target;
 if not found then return null; end if;
 if not exists(select 1 from ai_generation_jobs j join ai_credit_reservations r on r.generation_id=j.id
  join ai_generation_cost_events c on c.generation_id=j.id join ai_agent_app_failures f on f.generation_id=j.id
  where j.id=target and j.user_id=d.user_id and j.status='failed' and not j.retryable and j.provider_invoked
   and j.attempt_count=1 and j.completed_at=d.resolved_at and j.lease_owner is null and j.lease_until is null
   and agent_app_has_no_delivery(j.id) and to_jsonb(f)=d.original_failure
   and r.user_id=d.user_id and r.attempt_count=1 and r.status='released' and r.provider_invoked and r.final_status='failed'
   and r.credits=d.credits and r.price_version=f.price_version and r.settled_at=d.resolved_at
   and c.user_id=d.user_id and c.attempt_count=1 and c.status='failed' and c.provider_invoked
   and c.provider=j.provider and c.model=j.model
   and (select count(*)=1 from ai_credit_reservations where generation_id=target)
   and (select count(*)=1 from ai_generation_cost_events where generation_id=target)
   and c.provider_request_id=f.task_id::text and c.finished_at=d.resolved_at
   and exists(select 1 from platform_admin_audit_events e where e.source_event_key='ai-held:'||target::text
    and e.actor_id=d.actor_id and e.action=d.decision and e.metadata->>'failureSha256'=d.failure_sha256))
 then raise exception 'AI_HELD_SETTLEMENT_INCOMPLETE'; end if;
 return null;
end $$;
do $$declare tbl text; begin
 foreach tbl in array array['ai_agent_app_adjudications','ai_generation_jobs','ai_credit_reservations','ai_generation_cost_events',
  'ai_private_publications','ai_private_results','ai_agent_private_receipts','ai_display_publications'] loop
  execute format('create constraint trigger agent_held_complete after insert or update or delete on %I deferrable initially deferred for each row execute function check_agent_held_settlement()',tbl);
 end loop;
end $$;
create function guard_agent_held_audit() returns trigger language plpgsql as $$begin
 if OLD.source_event_key like 'ai-held:%' then raise exception 'AI_HELD_IMMUTABLE'; end if;
 return case when TG_OP='DELETE' then OLD else NEW end;
end $$;
create trigger agent_held_audit_immutable before update or delete on platform_admin_audit_events for each row execute function guard_agent_held_audit();

create function adjudicate_agent_held(target uuid, actor uuid, key uuid, expected_sha256 text)
 returns ai_agent_app_adjudications language plpgsql as $$
declare prior ai_agent_app_adjudications%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('ai-held:'||actor::text||':'||key::text,0));
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||target::text,0));
 if not exists(select 1 from ai_agent_held_grants g where g.generation_id=target and g.actor_id=actor
  and g.idempotency_key=key and g.failure_sha256=expected_sha256 and g.database_role=session_user)
 then raise exception 'AI_HELD_GRANT_REQUIRED'; end if;
 select * into prior from ai_agent_app_adjudications where generation_id=target;
 if found then
  if prior.actor_id<>actor or prior.idempotency_key<>key or prior.failure_sha256<>expected_sha256
   then raise exception 'AI_HELD_REPLAY_CONFLICT'; end if;
  return prior; -- Original receipt, independent of subsequent legitimate spending or grant expiry.
 end if;
 insert into ai_agent_app_adjudications(generation_id,actor_id,idempotency_key,failure_sha256)
 values(target,actor,key,expected_sha256) returning * into prior;
 return prior;
end $$;
revoke all on function adjudicate_agent_held(uuid,uuid,uuid,text) from public;
