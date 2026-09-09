import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Append-only candidate. Existing 0108 rows retain an unknown deadline until explicitly migrated.
const sql = `
alter table ai_agent_app_tasks add column dispatch_expires_at timestamptz;
create index agent_app_dispatch_deadline on ai_agent_app_tasks(agent,scope_hash,dispatch_expires_at) where dispatch_expires_at is not null;
create function guard_agent_app_deadline() returns trigger language plpgsql as $$
begin
 if TG_OP='UPDATE' then
  if NEW.dispatch_expires_at is distinct from OLD.dispatch_expires_at then raise exception 'AI_AGENT_DEADLINE_IMMUTABLE'; end if;
 elsif NEW.dispatch_expires_at is null or NEW.dispatch_expires_at-NEW.created_at not between interval '60 seconds' and interval '24 hours'
  or NEW.created_at not between clock_timestamp()-interval '5 seconds' and clock_timestamp()+interval '1 second'
 then raise exception 'AI_AGENT_DEADLINE_INVALID'; end if;
 return NEW;
end $$;
create trigger agent_app_deadline_guard before insert or update on ai_agent_app_tasks for each row execute function guard_agent_app_deadline();

create function agent_app_no_dispatch(target uuid) returns boolean language sql stable as $$
 select exists(select 1 from ai_generation_jobs where id=target and not provider_invoked)
 and not exists(select 1 from ai_generation_cost_events where generation_id=target and (provider_invoked or provider_request_id is not null))
 and not exists(select 1 from ai_agent_submissions where generation_id=target and (state<>'prepared' or dispatch_token is not null or task_id is not null))
 and not exists(select 1 from ai_display_agent_submissions where generation_id=target and (state<>'prepared' or dispatch_token is not null or task_id is not null))
 and not exists(select 1 from ai_agent_observations where generation_id=target)
 and not exists(select 1 from ai_agent_private_receipts where generation_id=target)
 and not exists(select 1 from ai_private_publications where generation_id=target)
 and not exists(select 1 from ai_private_results where generation_id=target)
 and not exists(select 1 from ai_display_publications where generation_id=target)
 and not exists(select 1 from ai_display_result_reviews where generation_id=target)
$$;
create function agent_app_can_cancel(target uuid) returns boolean language sql stable as $$
 select agent_app_no_dispatch(target) and exists(select 1 from ai_generation_jobs j
  join ai_credit_reservations r on r.generation_id=j.id and r.user_id=j.user_id and r.attempt_count=1
  where j.id=target and j.status in ('queued','processing') and j.attempt_count in (0,1)
   and r.status='reserved' and not r.provider_invoked and r.final_status is null and r.settled_at is null
   and r.credits=j.estimated_credits and r.price_version=j.billing_price_version
   and (j.attempt_count=0 and not exists(select 1 from ai_generation_cost_events c where c.generation_id=j.id)
    or j.attempt_count=1 and exists(select 1 from ai_generation_cost_events c where c.generation_id=j.id and c.user_id=j.user_id
     and c.attempt_count=1 and c.status='started' and c.finished_at is null)))
$$;
create table ai_agent_app_terminations (
 generation_id uuid primary key references ai_agent_app_tasks(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 idempotency_key uuid not null, reason text not null check(reason in ('user_cancelled','dispatch_expired')),
 attempt_count integer not null check(attempt_count in (0,1)), credits integer not null check(credits>0),
 price_version text not null, resolved_at timestamptz not null,
 unique(user_id,reason,idempotency_key)
);
create function guard_agent_app_termination() returns trigger language plpgsql as $$
declare job ai_generation_jobs%rowtype; route ai_agent_app_tasks%rowtype; active boolean;
begin
 if TG_OP<>'INSERT' then raise exception 'AI_AGENT_TERMINATION_IMMUTABLE'; end if;
 -- Match publication/worker lock order. The job row serializes every dispatch claim with cancellation.
 perform pg_advisory_xact_lock(hashtextextended('ai-private-result:'||NEW.generation_id::text,0));
 select account_status='active' into active from profiles where id=NEW.user_id for share;
 select * into job from ai_generation_jobs where id=NEW.generation_id and user_id=NEW.user_id for update;
 select * into route from ai_agent_app_tasks where generation_id=job.id and user_id=NEW.user_id for update;
 if route.generation_id is null or (NEW.reason='user_cancelled' and active is distinct from true)
 then raise exception 'AI_AGENT_APP_TASK_NOT_FOUND'; end if;
 perform 1 from ai_agent_submissions where generation_id=job.id for update;
 perform 1 from ai_display_agent_submissions where generation_id=job.id for update;
 perform 1 from ai_credit_reservations where generation_id=job.id for update;
 perform 1 from ai_credit_accounts where user_id=job.user_id for update;
 if not agent_app_can_cancel(job.id) then raise exception 'AI_AGENT_ALREADY_DISPATCHED'; end if;
 if NEW.reason='dispatch_expired' and (route.dispatch_expires_at is null or route.dispatch_expires_at>clock_timestamp() or NEW.idempotency_key<>job.id)
 then raise exception 'AI_AGENT_DISPATCH_NOT_EXPIRED'; end if;
 if not exists(select 1 from ai_credit_accounts where user_id=job.user_id and reserved_credits>=job.estimated_credits)
 then raise exception 'AI_AGENT_RESERVATION_INCONSISTENT'; end if;
 -- Receipt facts are chosen by the server, never by caller-supplied price or timestamps.
 NEW.attempt_count:=job.attempt_count; NEW.credits:=job.estimated_credits;
 NEW.price_version:=job.billing_price_version; NEW.resolved_at:=clock_timestamp();
 return NEW;
end $$;
create trigger agent_app_termination_guard before insert or update or delete on ai_agent_app_terminations for each row execute function guard_agent_app_termination();

create or replace function guard_agent_routed_generation() returns trigger language plpgsql as $$
declare route ai_agent_app_tasks%rowtype;
begin
 select * into route from ai_agent_app_tasks where generation_id=OLD.id;
 if not found then return NEW; end if;
 if row(NEW.user_id,NEW.project_id,NEW.kind,NEW.input,NEW.prompt,NEW.input_fingerprint,NEW.provider,NEW.model,NEW.mode,NEW.estimated_credits,NEW.billing_price_version)
  is distinct from row(OLD.user_id,OLD.project_id,OLD.kind,OLD.input,OLD.prompt,OLD.input_fingerprint,OLD.provider,OLD.model,OLD.mode,OLD.estimated_credits,OLD.billing_price_version)
 then raise exception 'AI_AGENT_ROUTE_IMMUTABLE'; end if;
 if OLD.status='cancelled' and NEW is distinct from OLD then raise exception 'AI_AGENT_TERMINATION_IMMUTABLE'; end if;
 if OLD.status='completed' and row(NEW.image_url,NEW.storage_path) is distinct from row(OLD.image_url,OLD.storage_path)
 then raise exception 'AI_AGENT_PRIVATE_RESULT_IMMUTABLE'; end if;
 if OLD.status in ('queued','processing') and NEW.status='cancelled' and NEW.attempt_count=OLD.attempt_count and not NEW.provider_invoked
  and agent_app_no_dispatch(OLD.id) and exists(select 1 from ai_agent_app_terminations t where t.generation_id=OLD.id and t.user_id=OLD.user_id
   and t.attempt_count=OLD.attempt_count and NEW.completed_at=t.resolved_at and NEW.cancel_requested_at=t.resolved_at)
 then return NEW; end if;
 if OLD.status='queued' and NEW.status='processing' then
  if OLD.attempt_count<>0 or NEW.attempt_count<>1 or route.claim_worker is null or NEW.lease_owner is distinct from route.claim_worker
   then raise exception 'AI_AGENT_DEDICATED_CLAIM_REQUIRED'; end if;
 elsif NEW.attempt_count<>OLD.attempt_count or (OLD.provider_invoked and not NEW.provider_invoked)
  then raise exception 'AI_AGENT_ORIGINAL_ATTEMPT_REQUIRED';
 elsif NEW.status is distinct from OLD.status then
  if not (OLD.status='processing' and NEW.status='completed' and exists(select 1 from ai_private_publications p
   where p.generation_id=OLD.id and p.user_id=OLD.user_id and p.attempt_count=OLD.attempt_count
    and NEW.image_url='/api/ai/private-results/'||OLD.id::text||'/content'))
   then raise exception 'AI_AGENT_TERMINAL_AUTHORITY_REQUIRED'; end if;
 end if;
 return NEW;
end $$;
create or replace function guard_display_generation_terminal() returns trigger language plpgsql as $$
begin
 if not exists(select 1 from ai_display_agent_submissions where generation_id=OLD.id) then return NEW; end if;
 if row(NEW.attempt_count,NEW.project_id,NEW.user_id,NEW.input,NEW.estimated_credits,NEW.billing_price_version,NEW.kind,NEW.provider,NEW.model,NEW.mode)
  is distinct from row(OLD.attempt_count,OLD.project_id,OLD.user_id,OLD.input,OLD.estimated_credits,OLD.billing_price_version,OLD.kind,OLD.provider,OLD.model,OLD.mode)
 then raise exception 'AI_DISPLAY_RESULT_AUTHORITY_REQUIRED'; end if;
 if OLD.status='processing' and NEW.status='cancelled' and agent_app_no_dispatch(OLD.id)
  and exists(select 1 from ai_agent_app_terminations where generation_id=OLD.id and user_id=OLD.user_id and attempt_count=OLD.attempt_count)
 then return NEW; end if;
 if NEW.status is distinct from OLD.status and not (
  OLD.status='processing' and NEW.status='completed' and exists(select 1 from ai_display_publication_objects a
   where a.generation_id=NEW.id and a.user_id=NEW.user_id and a.is_primary and a.state='publishing'
    and a.object_key=NEW.storage_path and NEW.image_url='/api/ai/private-results/'||NEW.id::text||'/content'
    and a.expires_at>clock_timestamp())) then raise exception 'AI_DISPLAY_RESULT_AUTHORITY_REQUIRED'; end if;
 return NEW;
end $$;

create function settle_agent_app_termination() returns trigger language plpgsql as $$
begin
 update ai_generation_jobs set status='cancelled',lease_owner=null,lease_until=null,retryable=false,
  error_code=null,error_message=null,cancel_requested_at=NEW.resolved_at,completed_at=NEW.resolved_at,updated_at=NEW.resolved_at
  where id=NEW.generation_id;
 update ai_generation_cost_events set status='cancelled',finished_at=NEW.resolved_at where generation_id=NEW.generation_id and status='started';
 update ai_credit_reservations set status='released',final_status='cancelled',settled_at=NEW.resolved_at
  where generation_id=NEW.generation_id and attempt_count=1 and status='reserved';
 if not found then raise exception 'AI_AGENT_RESERVATION_INCONSISTENT'; end if;
 update ai_credit_accounts set reserved_credits=reserved_credits-NEW.credits,available_credits=available_credits+NEW.credits,updated_at=NEW.resolved_at
  where user_id=NEW.user_id and reserved_credits>=NEW.credits;
 if not found then raise exception 'AI_AGENT_RESERVATION_INCONSISTENT'; end if;
 update ai_agent_app_tasks set claim_worker=null,reason=null where generation_id=NEW.generation_id;
 return null;
end $$;
create trigger agent_app_termination_settle after insert on ai_agent_app_terminations for each row execute function settle_agent_app_termination();
-- Keep the existing generic/design/display cancellation evidence checks. Only the new
-- undispatched receipt can additionally authorize a routed queued-to-cancelled transition.
create or replace function validate_ai_generation_cancel_transition() returns trigger language plpgsql as $$begin
 if (old.status='queued' and new.status='cancelled') or (old.status='processing' and new.status='cancel_requested') then
  if not exists(select 1 from ai_generation_cancel_receipts r where r.user_id=new.user_id and r.generation_id=new.id and r.expected_status=old.status and r.expected_attempt_count=old.attempt_count and r.result_status=new.status)
   and not exists(select 1 from ai_design_generation_cancel_receipts r where r.user_id=new.user_id and r.generation_id=new.id and r.result_generation_status=new.status)
   and not exists(select 1 from ai_display_session_cancel_receipts r cross join lateral jsonb_each_text(r.generation_ids) binding where r.user_id=new.user_id and binding.value=new.id::text and r.result_job_statuses->>binding.key=new.status)
   and not exists(select 1 from ai_agent_app_terminations t where t.generation_id=new.id and t.user_id=new.user_id
    and old.status='queued' and new.status='cancelled' and t.attempt_count=old.attempt_count and new.attempt_count=old.attempt_count
    and t.resolved_at=new.completed_at and t.resolved_at=new.cancel_requested_at and agent_app_no_dispatch(new.id))
  then raise exception 'AI_GENERATION_CANCEL_RECEIPT_REQUIRED' using errcode='23514';end if;
 end if;
 return new;
end$$;
create function check_agent_app_termination() returns trigger language plpgsql as $$
declare target uuid;
begin
 target:=NEW.generation_id;
 if exists(select 1 from ai_agent_app_terminations t where t.generation_id=target) and not exists(
  select 1 from ai_agent_app_terminations t join ai_generation_jobs j on j.id=t.generation_id and j.user_id=t.user_id
   join ai_credit_reservations r on r.generation_id=j.id and r.attempt_count=1 and r.user_id=j.user_id
  where t.generation_id=target and j.status='cancelled' and j.attempt_count=t.attempt_count and agent_app_no_dispatch(target)
   and j.cancel_requested_at=t.resolved_at and j.completed_at=t.resolved_at and r.status='released' and r.final_status='cancelled'
   and not r.provider_invoked and r.settled_at=t.resolved_at and r.credits=t.credits and r.price_version=t.price_version
   and (t.attempt_count=0 or exists(select 1 from ai_generation_cost_events c where c.generation_id=target and c.attempt_count=t.attempt_count
    and c.user_id=t.user_id and c.status='cancelled' and c.finished_at=t.resolved_at)))
 then raise exception 'AI_AGENT_TERMINATION_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger agent_app_termination_complete after insert on ai_agent_app_terminations deferrable initially deferred for each row execute function check_agent_app_termination();
create constraint trigger agent_app_termination_credit after update or insert on ai_credit_reservations deferrable initially deferred for each row execute function check_agent_app_termination();

create function guard_agent_app_dispatch_deadline() returns trigger language plpgsql as $$
declare deadline timestamptz;
begin
 select dispatch_expires_at into deadline from ai_agent_app_tasks where generation_id=NEW.generation_id;
 if not found then return NEW; end if;
 -- Already dispatched receipts may bind after the deadline. A 404 never authorizes another dispatch.
 if NEW.state in ('prepared','dispatching') then
  perform 1 from ai_generation_jobs where id=NEW.generation_id and status='processing' for update;
  if not found then raise exception 'AI_AGENT_ALREADY_TERMINATED'; end if;
  if deadline is not null and deadline<=clock_timestamp() then raise exception 'AI_AGENT_DISPATCH_EXPIRED'; end if;
 end if;
 return NEW;
end $$;
create trigger agent_app_creative_deadline before insert or update on ai_agent_submissions for each row execute function guard_agent_app_dispatch_deadline();
create trigger agent_app_display_deadline before insert or update on ai_display_agent_submissions for each row execute function guard_agent_app_dispatch_deadline();
create function check_agent_app_dispatch_invocation() returns trigger language plpgsql as $$
begin
 if NEW.state<>'prepared' and exists(select 1 from ai_agent_app_tasks where generation_id=NEW.generation_id)
  and not exists(select 1 from ai_generation_jobs j join ai_generation_cost_events c on c.generation_id=j.id and c.attempt_count=j.attempt_count
   where j.id=NEW.generation_id and j.provider_invoked and c.provider_invoked)
 then raise exception 'AI_AGENT_DISPATCH_INVOCATION_REQUIRED'; end if;
 return null;
end $$;
create constraint trigger agent_app_creative_invocation after insert or update on ai_agent_submissions deferrable initially deferred for each row execute function check_agent_app_dispatch_invocation();
create constraint trigger agent_app_display_invocation after insert or update on ai_display_agent_submissions deferrable initially deferred for each row execute function check_agent_app_dispatch_invocation();
`;
export const agentAppTerminationCandidateMigration: PostgresMigration = Object.freeze({ id: "0109_agent_app_termination_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); } });
