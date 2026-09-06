import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Explicit candidate only. Not registered in the frozen 0001–0093 runtime manifest.
const sql=`
create table ai_agent_submissions (
  generation_id uuid primary key references ai_generation_jobs(id) on delete restrict,
  user_id uuid not null references profiles(id) on delete restrict,
  project_id uuid not null,
  scope_hash text not null check(scope_hash ~ '^[a-f0-9]{64}$'),
  idempotency_key uuid not null,
  request_body text not null check(octet_length(request_body)<=262144),
  request_fingerprint text not null check(request_fingerprint=encode(sha256(convert_to(request_body,'UTF8')),'hex')),
  state text not null check(state in('prepared','dispatching','outcome_unknown','bound')),
  dispatch_token uuid unique,
  dispatch_attempt integer,
  dispatch_worker text,
  task_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(scope_hash,idempotency_key),
  unique(scope_hash,task_id),
  check((jsonb_typeof(request_body::jsonb)='object'
    and request_body::jsonb->>'user_id'=user_id::text
    and request_body::jsonb->>'project_id'=project_id::text
    and jsonb_typeof(request_body::jsonb->'creative')='object') is true),
  check((case when state='prepared' then dispatch_token is null and dispatch_attempt is null and dispatch_worker is null and task_id is null
    else dispatch_token is not null and dispatch_attempt>0 and dispatch_worker is not null and length(dispatch_worker)>0
      and (state='bound')=(task_id is not null) end) is true)
);
create index ai_agent_submission_owner_idx on ai_agent_submissions(user_id,generation_id);
create function guard_ai_agent_submission() returns trigger language plpgsql as $$
begin
  if TG_OP='DELETE' then raise exception 'AI_AGENT_SUBMISSION_IMMUTABLE'; end if;
  if TG_OP='INSERT' then
    if NEW.state<>'prepared' or not exists(select 1 from ai_generation_jobs j where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id)
      then raise exception 'AI_AGENT_SUBMISSION_OWNER_INVALID'; end if;
    return NEW;
  end if;
  if row(NEW.generation_id,NEW.user_id,NEW.project_id,NEW.scope_hash,NEW.idempotency_key,NEW.request_body,NEW.request_fingerprint,NEW.created_at)
    is distinct from row(OLD.generation_id,OLD.user_id,OLD.project_id,OLD.scope_hash,OLD.idempotency_key,OLD.request_body,OLD.request_fingerprint,OLD.created_at)
    then raise exception 'AI_AGENT_SUBMISSION_IMMUTABLE'; end if;
  if OLD.state='prepared' then
    if NEW.state<>'dispatching' or not exists(select 1 from ai_generation_jobs j where j.id=NEW.generation_id and j.user_id=NEW.user_id
      and j.status='processing' and j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker and j.lease_until>clock_timestamp())
      then raise exception 'AI_AGENT_DISPATCH_FENCE_INVALID'; end if;
  else
    if row(NEW.dispatch_token,NEW.dispatch_attempt,NEW.dispatch_worker) is distinct from row(OLD.dispatch_token,OLD.dispatch_attempt,OLD.dispatch_worker)
      then raise exception 'AI_AGENT_DISPATCH_IMMUTABLE'; end if;
    if not ((OLD.state='dispatching' and NEW.state in('outcome_unknown','bound')) or (OLD.state='outcome_unknown' and NEW.state='bound'))
      then raise exception 'AI_AGENT_SUBMISSION_TRANSITION_INVALID'; end if;
  end if;
  NEW.updated_at=clock_timestamp();
  return NEW;
end $$;
create trigger ai_agent_submission_guard before insert or update or delete on ai_agent_submissions for each row execute function guard_ai_agent_submission();
`;

export const creativeAgentSubmissionCandidateMigration:PostgresMigration=Object.freeze({
  id:"0094_creative_agent_submission_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
  async up(transaction:QueryExecutor){await transaction.query(sql);},
});
