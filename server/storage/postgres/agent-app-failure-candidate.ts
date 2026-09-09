import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Candidate after 0109. No default release policy, retroactive refund, or generic retry.
const sql = `
alter table ai_agent_app_tasks add column undelivered_policy text not null default 'hold_for_review_v1'
 check(undelivered_policy in ('hold_for_review_v1','release_undelivered_v1'));
alter table ai_agent_app_tasks alter column undelivered_policy drop default;
create table ai_agent_app_prices (
 agent text not null,scope_hash text not null,price_version text not null,credits integer not null,
 provider text not null,model text not null,undelivered_policy text not null,
 primary key(agent,scope_hash,price_version)
);
insert into ai_agent_app_prices select distinct a.agent,a.scope_hash,j.billing_price_version,j.estimated_credits,j.provider,j.model,a.undelivered_policy
 from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id;
create function guard_agent_app_price() returns trigger language plpgsql as $$begin
 if TG_OP<>'INSERT' then raise exception 'AI_AGENT_PRICE_IMMUTABLE'; end if;
 if NEW.agent not in ('creative','display') or NEW.scope_hash !~ '^[a-f0-9]{64}$' or NEW.credits not between 1 and 10000
  or NEW.undelivered_policy not in ('hold_for_review_v1','release_undelivered_v1') then raise exception 'AI_AGENT_PRICE_INVALID'; end if;
 return NEW;
end $$;
create trigger agent_app_price_guard before insert or update or delete on ai_agent_app_prices for each row execute function guard_agent_app_price();
create function guard_agent_app_failure_policy() returns trigger language plpgsql as $$begin
 if TG_OP='UPDATE' and NEW.undelivered_policy is distinct from OLD.undelivered_policy then raise exception 'AI_AGENT_FAILURE_POLICY_IMMUTABLE'; end if;
 if not exists(select 1 from ai_agent_app_prices p join ai_generation_jobs j on j.id=NEW.generation_id
  where p.agent=NEW.agent and p.scope_hash=NEW.scope_hash and p.price_version=j.billing_price_version and p.credits=j.estimated_credits
   and p.provider=j.provider and p.model=j.model and p.undelivered_policy=NEW.undelivered_policy)
 then raise exception 'AI_AGENT_PRICE_POLICY_CONFLICT'; end if;
 return NEW;
end $$;
create trigger agent_app_failure_policy_guard before insert or update on ai_agent_app_tasks for each row execute function guard_agent_app_failure_policy();

create table ai_agent_app_failures (
 generation_id uuid primary key references ai_agent_app_tasks(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,attempt_count integer not null check(attempt_count=1),worker_id text not null,
 task_id uuid not null,task_version integer not null check(task_version>0),scope_hash text not null,request_fingerprint text not null,
 reason text not null check(reason in ('upstream_failed','partial_result','content_rejected')),
 proof_json text not null check(octet_length(proof_json)<=16384),
 evidence_sha256 text not null check(evidence_sha256 ~ '^[a-f0-9]{64}$'),
 undelivered_policy text not null,credits integer not null,price_version text not null,recorded_at timestamptz not null
);
create function agent_app_has_no_delivery(target uuid) returns boolean language sql stable as $$
 select not exists(select 1 from ai_private_publications where generation_id=target)
 and not exists(select 1 from ai_private_results where generation_id=target)
 and not exists(select 1 from ai_agent_private_receipts where generation_id=target)
 and not exists(select 1 from ai_display_publications where generation_id=target)
$$;
create function guard_agent_app_failure() returns trigger language plpgsql as $$
declare job ai_generation_jobs%rowtype; route ai_agent_app_tasks%rowtype; proof jsonb; selected text[]; partitioned text[];
begin
 if TG_OP<>'INSERT' then raise exception 'AI_AGENT_FAILURE_IMMUTABLE'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||NEW.generation_id::text,0));
 perform 1 from profiles where id=NEW.user_id and account_status='active' for share;
 if not found then raise exception 'AI_AGENT_FAILURE_AUTHORITY_INVALID'; end if;
 select * into job from ai_generation_jobs where id=NEW.generation_id and user_id=NEW.user_id for update;
 select * into route from ai_agent_app_tasks where generation_id=job.id for update;
 if (job.status='processing' and job.attempt_count=NEW.attempt_count and job.provider_invoked and job.lease_owner=NEW.worker_id
  and job.lease_until>clock_timestamp() and route.scope_hash=NEW.scope_hash and agent_app_has_no_delivery(job.id)) is not true
 then raise exception 'AI_AGENT_FAILURE_AUTHORITY_INVALID'; end if;
 if not (exists(select 1 from ai_agent_submissions s where route.agent='creative' and s.generation_id=job.id and s.user_id=job.user_id and s.state='bound'
   and s.scope_hash=NEW.scope_hash and s.task_id=NEW.task_id and s.request_fingerprint=NEW.request_fingerprint)
  or exists(select 1 from ai_display_agent_submissions s where route.agent='display' and s.generation_id=job.id and s.user_id=job.user_id and s.state='bound'
   and s.scope_hash=NEW.scope_hash and s.task_id=NEW.task_id and s.request_fingerprint=NEW.request_fingerprint))
 then raise exception 'AI_AGENT_FAILURE_BINDING_INVALID'; end if;
 proof:=NEW.proof_json::jsonb;
 if jsonb_typeof(proof) is distinct from 'object' then raise exception 'AI_AGENT_FAILURE_PROOF_INVALID'; end if;
 if NEW.reason='upstream_failed' then
  if proof is distinct from '{"status":"failed"}'::jsonb then raise exception 'AI_AGENT_FAILURE_PROOF_INVALID'; end if;
 elsif NEW.reason='content_rejected' then
  if (proof->>'status'='completed' and proof->>'decision'='block' and proof->>'sha256' ~ '^[a-f0-9]{64}$'
   and proof->>'artifactId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' and proof->>'reviewId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
   and proof->>'reviewPolicy' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$') is not true then raise exception 'AI_AGENT_FAILURE_PROOF_INVALID'; end if;
 elsif NEW.reason='partial_result' then
  if (route.agent='display' and proof->>'status'='completed' and proof->>'snapshotSha256' ~ '^[a-f0-9]{64}$'
   and jsonb_typeof(proof->'generated')='array' and jsonb_typeof(proof->'failed')='array') is not true then raise exception 'AI_AGENT_FAILURE_PROOF_INVALID'; end if;
  if jsonb_array_length(proof->'generated')<1 or jsonb_array_length(proof->'failed')<1 then raise exception 'AI_AGENT_FAILURE_PROOF_INVALID'; end if;
  select array_agg(value order by value) into selected from jsonb_array_elements_text(job.input->'display_agent'->'selection'->'outputs');
  select array_agg(value order by value) into partitioned from jsonb_array_elements_text((proof->'generated')||(proof->'failed'));
  if selected is distinct from partitioned then raise exception 'AI_AGENT_FAILURE_PROOF_INVALID'; end if;
 end if;
 if route.agent='creative' and not exists(select 1 from ai_agent_observations o where o.generation_id=job.id and o.user_id=job.user_id
  and o.attempt_count=NEW.attempt_count and o.task_id=NEW.task_id and o.scope_hash=NEW.scope_hash
  and o.status=case when NEW.reason='upstream_failed' then 'failed' else 'completed' end)
 then raise exception 'AI_AGENT_FAILURE_OBSERVATION_REQUIRED'; end if;
 perform 1 from ai_credit_reservations where generation_id=job.id for update;
 perform 1 from ai_credit_accounts where user_id=job.user_id for update;
 if not exists(select 1 from ai_credit_reservations r join ai_generation_cost_events c on c.generation_id=r.generation_id and c.attempt_count=r.attempt_count
  join ai_credit_accounts a on a.user_id=r.user_id where r.generation_id=job.id and r.user_id=job.user_id and r.attempt_count=1
   and r.credits=job.estimated_credits and r.price_version=job.billing_price_version and r.status='reserved' and r.settled_at is null and r.final_status is null
   and c.user_id=job.user_id and c.status='started' and c.provider_invoked and a.reserved_credits>=r.credits)
 then raise exception 'AI_AGENT_FAILURE_RESERVATION_INVALID'; end if;
 NEW.evidence_sha256:=encode(sha256(convert_to(NEW.proof_json,'UTF8')),'hex');
 NEW.undelivered_policy:=route.undelivered_policy; NEW.credits:=job.estimated_credits; NEW.price_version:=job.billing_price_version; NEW.recorded_at:=clock_timestamp();
 return NEW;
end $$;
create trigger agent_app_failure_guard before insert or update or delete on ai_agent_app_failures for each row execute function guard_agent_app_failure();

-- Preserve the 0109 transition checks and add only the receipt-authorized failure
-- branch. Refuse a different baseline instead of silently replacing other rules.
do $$declare body text; anchor text;
begin
 select pg_get_functiondef('guard_agent_routed_generation()'::regprocedure) into body;
 anchor:=' if OLD.status=''cancelled'' and NEW is distinct from OLD then raise exception ''AI_AGENT_TERMINATION_IMMUTABLE''; end if;';
 if position(anchor in body)=0 then raise exception 'AI_AGENT_GUARD_BASELINE_INVALID'; end if;
 body:=replace(body,anchor,anchor||'
 if exists(select 1 from ai_agent_app_failures f where f.generation_id=OLD.id) then
  if OLD.status=''failed'' and NEW is distinct from OLD then raise exception ''AI_AGENT_FAILURE_IMMUTABLE''; end if;
  if OLD.status=''processing'' and NEW.status=''failed'' and NEW.attempt_count=OLD.attempt_count and NEW.provider_invoked
   and agent_app_has_no_delivery(OLD.id) and exists(select 1 from ai_agent_app_failures f where f.generation_id=OLD.id
    and f.undelivered_policy=''release_undelivered_v1'' and f.recorded_at=NEW.completed_at) then return NEW; end if;
  if NEW.status is distinct from OLD.status then raise exception ''AI_AGENT_FAILURE_IMMUTABLE''; end if;
 end if;');
 execute body;
 select pg_get_functiondef('guard_display_generation_terminal()'::regprocedure) into body;
 anchor:=' if OLD.status=''processing'' and NEW.status=''cancelled'' and agent_app_no_dispatch(OLD.id)';
 if position(anchor in body)=0 then raise exception 'AI_AGENT_GUARD_BASELINE_INVALID'; end if;
 body:=replace(body,anchor,' if OLD.status=''processing'' and NEW.status=''failed'' and exists(select 1 from ai_agent_app_failures f
  where f.generation_id=OLD.id and f.undelivered_policy=''release_undelivered_v1'' and f.recorded_at=NEW.completed_at)
 then return NEW; end if;
'||anchor);
 execute body;
end $$;
create function settle_agent_app_failure() returns trigger language plpgsql as $$begin
 if NEW.undelivered_policy='release_undelivered_v1' then
  update ai_generation_jobs set status='failed',retryable=false,lease_owner=null,lease_until=null,error_code='AI_AGENT_UNDELIVERED',
   error_message='Agent task ended without a deliverable',completed_at=NEW.recorded_at,updated_at=NEW.recorded_at where id=NEW.generation_id;
  update ai_generation_cost_events set status='failed',provider_request_id=NEW.task_id::text,error_code='AI_AGENT_UNDELIVERED',finished_at=NEW.recorded_at
   where generation_id=NEW.generation_id and attempt_count=NEW.attempt_count and status='started';
  if not found then raise exception 'AI_AGENT_FAILURE_RESERVATION_INVALID'; end if;
  update ai_credit_reservations set status='released',provider_invoked=true,final_status='failed',settled_at=NEW.recorded_at
   where generation_id=NEW.generation_id and attempt_count=1 and status='reserved';
  if not found then raise exception 'AI_AGENT_FAILURE_RESERVATION_INVALID'; end if;
  update ai_credit_accounts set available_credits=available_credits+NEW.credits,reserved_credits=reserved_credits-NEW.credits,updated_at=NEW.recorded_at
   where user_id=NEW.user_id and reserved_credits>=NEW.credits;
  if not found then raise exception 'AI_AGENT_FAILURE_RESERVATION_INVALID'; end if;
 end if;
 return null;
end $$;
create trigger agent_app_failure_settle after insert on ai_agent_app_failures for each row execute function settle_agent_app_failure();
create function guard_agent_failed_publication() returns trigger language plpgsql as $$begin
 perform 1 from ai_generation_jobs where id=NEW.generation_id for update;
 if exists(select 1 from ai_agent_app_failures where generation_id=NEW.generation_id) then raise exception 'AI_AGENT_FAILURE_IMMUTABLE'; end if;
 return NEW;
end $$;
create trigger agent_failed_private_publication before insert or update on ai_private_publications for each row execute function guard_agent_failed_publication();
create trigger agent_failed_private_receipt before insert or update on ai_agent_private_receipts for each row execute function guard_agent_failed_publication();
create trigger agent_failed_display_publication before insert or update on ai_display_publications for each row execute function guard_agent_failed_publication();
create function check_agent_app_failure() returns trigger language plpgsql as $$begin
 if exists(select 1 from ai_agent_app_failures f where f.generation_id=NEW.generation_id and f.undelivered_policy='release_undelivered_v1')
  and not exists(select 1 from ai_agent_app_failures f join ai_generation_jobs j on j.id=f.generation_id and j.user_id=f.user_id
   join ai_credit_reservations r on r.generation_id=j.id and r.attempt_count=f.attempt_count and r.user_id=f.user_id
   join ai_generation_cost_events c on c.generation_id=j.id and c.attempt_count=f.attempt_count and c.user_id=f.user_id
   where f.generation_id=NEW.generation_id and j.status='failed' and not j.retryable and j.provider_invoked and j.completed_at=f.recorded_at
    and j.attempt_count=f.attempt_count and agent_app_has_no_delivery(j.id) and r.status='released' and r.provider_invoked and r.final_status='failed'
    and r.credits=f.credits and r.price_version=f.price_version and r.settled_at=f.recorded_at
    and c.status='failed' and c.provider_invoked and c.provider_request_id=f.task_id::text and c.finished_at=f.recorded_at)
 then raise exception 'AI_AGENT_FAILURE_SETTLEMENT_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger agent_app_failure_complete after insert on ai_agent_app_failures deferrable initially deferred for each row execute function check_agent_app_failure();
create constraint trigger agent_app_failure_credit after insert or update on ai_credit_reservations deferrable initially deferred for each row execute function check_agent_app_failure();
`;
export const agentAppFailureCandidateMigration: PostgresMigration = Object.freeze({ id: "0110_agent_app_failure_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); } });
