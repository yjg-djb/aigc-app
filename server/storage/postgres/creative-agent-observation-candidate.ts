import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Independent candidate; 0094 and the frozen 0001–0093 runtime manifest are unchanged.
const sql=`
create table ai_agent_observations (
  generation_id uuid primary key references ai_agent_submissions(generation_id) on delete restrict,
  user_id uuid not null,
  scope_hash text not null,
  task_id uuid not null,
  status text not null check(status in('queued','processing','completed','failed')),
  attempt_count integer not null check(attempt_count>0),
  worker_id text not null check(length(worker_id) between 1 and 512),
  version integer not null default 1 check(version>0),
  created_at timestamptz not null default clock_timestamp(),
  observed_at timestamptz not null default clock_timestamp()
);
create function guard_ai_agent_observation() returns trigger language plpgsql as $$
declare current_job ai_generation_jobs%rowtype;
begin
  if TG_OP='DELETE' then raise exception 'AI_AGENT_OBSERVATION_IMMUTABLE'; end if;
  select * into current_job from ai_generation_jobs j where j.id=NEW.generation_id and j.user_id=NEW.user_id for update;
  if not found then raise exception 'AI_AGENT_OBSERVATION_FENCE_INVALID'; end if;
  if (current_job.status='processing' and current_job.attempt_count=NEW.attempt_count and current_job.lease_owner=NEW.worker_id
    and current_job.lease_until>clock_timestamp()) is not true then raise exception 'AI_AGENT_OBSERVATION_FENCE_INVALID'; end if;
  if not exists(select 1 from ai_agent_submissions s where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id
    and s.scope_hash=NEW.scope_hash and s.state='bound' and s.task_id=NEW.task_id)
    then raise exception 'AI_AGENT_OBSERVATION_BINDING_INVALID'; end if;
  if TG_OP='INSERT' then
    if NEW.version<>1 then raise exception 'AI_AGENT_OBSERVATION_VERSION_INVALID'; end if;
    NEW.created_at=clock_timestamp();
  else
    if row(NEW.generation_id,NEW.user_id,NEW.scope_hash,NEW.task_id,NEW.created_at)
      is distinct from row(OLD.generation_id,OLD.user_id,OLD.scope_hash,OLD.task_id,OLD.created_at)
      then raise exception 'AI_AGENT_OBSERVATION_IMMUTABLE'; end if;
    if NEW.version<>OLD.version+1 or NEW.attempt_count<OLD.attempt_count
      then raise exception 'AI_AGENT_OBSERVATION_VERSION_INVALID'; end if;
    if (OLD.status='processing' and NEW.status='queued')
      or (OLD.status in('completed','failed') and NEW.status<>OLD.status)
      then raise exception 'AI_AGENT_OBSERVATION_STATE_CONFLICT'; end if;
  end if;
  NEW.observed_at=clock_timestamp();
  return NEW;
end $$;
create trigger ai_agent_observation_guard before insert or update or delete on ai_agent_observations
  for each row execute function guard_ai_agent_observation();
`;
export const creativeAgentObservationCandidateMigration:PostgresMigration=Object.freeze({
  id:"0095_creative_agent_observation_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
  async up(transaction:QueryExecutor){await transaction.query(sql);},
});
