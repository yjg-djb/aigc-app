import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Explicit candidate only; requires 0103 and is not installed by the main Worker.
const sql=`
create table ai_display_agent_submissions (
 generation_id uuid primary key references ai_generation_jobs(id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict, project_id uuid not null,
 confirmation_id uuid not null references ai_design_confirmations(id) on delete restrict,
 scope_hash text not null check(scope_hash ~ '^[a-f0-9]{64}$'), idempotency_key uuid not null,
 intent_json text not null check(octet_length(intent_json)<=16384),
 request_body text not null check(octet_length(request_body)<=524288),
 request_fingerprint text not null check(request_fingerprint=encode(sha256(convert_to(request_body,'UTF8')),'hex')),
 design_reference_expires_at timestamptz not null,
 state text not null check(state in ('prepared','dispatching','outcome_unknown','bound')),
 dispatch_token uuid unique, dispatch_attempt integer, dispatch_worker text, task_id uuid,
 unique(scope_hash,idempotency_key),unique(scope_hash,task_id),
 check((jsonb_typeof(request_body::jsonb)='object' and request_body::jsonb->>'user_id'=user_id::text
  and request_body::jsonb->>'project_id'=project_id::text
  and intent_json::jsonb->>'projectId'=project_id::text
  and intent_json::jsonb->'selection'->>'confirmationId'=confirmation_id::text) is true),
 check((case when state='prepared' then dispatch_token is null and dispatch_attempt is null and dispatch_worker is null and task_id is null
  else dispatch_token is not null and dispatch_attempt>0 and length(dispatch_worker)>0 and (state='bound')=(task_id is not null) end) is true)
);
create function guard_display_agent_submission() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' then raise exception 'AI_DISPLAY_SUBMISSION_IMMUTABLE'; end if;
 if TG_OP='UPDATE' then
  if row(NEW.generation_id,NEW.user_id,NEW.project_id,NEW.confirmation_id,NEW.scope_hash,NEW.idempotency_key,NEW.intent_json,NEW.request_body,NEW.request_fingerprint,NEW.design_reference_expires_at)
   is distinct from row(OLD.generation_id,OLD.user_id,OLD.project_id,OLD.confirmation_id,OLD.scope_hash,OLD.idempotency_key,OLD.intent_json,OLD.request_body,OLD.request_fingerprint,OLD.design_reference_expires_at)
   then raise exception 'AI_DISPLAY_SUBMISSION_IMMUTABLE'; end if;
  if OLD.state='prepared' then
   if NEW.state<>'dispatching' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
  else
   if row(NEW.dispatch_token,NEW.dispatch_attempt,NEW.dispatch_worker) is distinct from row(OLD.dispatch_token,OLD.dispatch_attempt,OLD.dispatch_worker)
    or not ((OLD.state='dispatching' and NEW.state in('outcome_unknown','bound')) or (OLD.state='outcome_unknown' and NEW.state='bound'))
    then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
   return NEW;
  end if;
 elsif NEW.state<>'prepared' then raise exception 'AI_DISPLAY_TRANSITION_INVALID';
 end if;
 if not exists(select 1 from ai_generation_jobs j
  join profiles p on p.id=j.user_id
  join ai_credit_reservations cr on cr.generation_id=j.id and cr.user_id=j.user_id and cr.attempt_count=j.attempt_count
  join ai_generation_cost_events cost on cost.generation_id=j.id and cost.user_id=j.user_id and cost.attempt_count=j.attempt_count
  join ai_design_confirmations c on c.id=NEW.confirmation_id and c.user_id=j.user_id
  join ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=j.user_id and s.project_id=j.project_id
  join ai_private_results r on r.generation_id=s.generation_id and r.user_id=s.user_id
  join ai_generation_jobs source on source.id=s.generation_id and source.user_id=s.user_id
  where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and j.kind='scene'
   and j.status='processing' and j.lease_until>clock_timestamp() and p.account_status='active'
   and (NEW.state='prepared' or (j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker))
   and j.input->'display_agent'=NEW.intent_json::jsonb
   and cr.status='reserved' and cr.credits=j.estimated_credits and cr.price_version=j.billing_price_version and cost.status='started'
   and not exists(select 1 from ai_agent_submissions creative where creative.generation_id=j.id)
   and r.state='active' and r.expires_at>clock_timestamp() and r.sha256=s.asset_sha256 and source.status='completed'
   and source.image_url='/api/ai/private-results/'||source.id::text||'/content' and source.storage_path=r.object_key
   and NEW.design_reference_expires_at>clock_timestamp() and NEW.design_reference_expires_at<=r.expires_at
   and NEW.intent_json::jsonb->'selection'->>'sourceTaskId'=s.task_id::text
   and (NEW.intent_json::jsonb->'selection'->>'sourceTaskVersion')::integer=s.task_version
   and NEW.intent_json::jsonb->'selection'->>'identityFingerprintSha256'=s.identity_sha256
   and NEW.request_body::jsonb->'design_brief'=s.brief_json::jsonb
   and NEW.request_body::jsonb->'design_asset'->>'mime_type'=r.content_type)
 then raise exception 'AI_DISPLAY_DISPATCH_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_guard before insert or update or delete on ai_display_agent_submissions
 for each row execute function guard_display_agent_submission();
-- This candidate records dispatch and receipt only. Neither the generic worker nor
-- a receipt may settle a display job before its separate private-result authority exists.
create function guard_display_generation_terminal() returns trigger language plpgsql as $$
begin
 if exists(select 1 from ai_display_agent_submissions s where s.generation_id=OLD.id)
  and (NEW.status is distinct from OLD.status or NEW.attempt_count is distinct from OLD.attempt_count
   or NEW.project_id is distinct from OLD.project_id or NEW.user_id is distinct from OLD.user_id
   or NEW.input is distinct from OLD.input or NEW.estimated_credits is distinct from OLD.estimated_credits
   or NEW.billing_price_version is distinct from OLD.billing_price_version)
 then raise exception 'AI_DISPLAY_RESULT_AUTHORITY_REQUIRED'; end if;
 return NEW;
end $$;
create trigger display_generation_terminal_guard before update on ai_generation_jobs
 for each row execute function guard_display_generation_terminal();
`;
export const displayAgentSubmissionCandidateMigration:PostgresMigration=Object.freeze({id:"0104_display_agent_submission_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
  async up(tx:QueryExecutor){await tx.query(sql);}});
