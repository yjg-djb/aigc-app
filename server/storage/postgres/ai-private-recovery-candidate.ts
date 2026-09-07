import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

const sql = `
create table ai_private_recovery_jobs (
 generation_id uuid primary key references ai_agent_submissions(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict, scope_hash text not null,
 attempt_count integer not null check(attempt_count>0),
 state text not null check(state in('leased','retry_wait','needs_review','completed')),
 token uuid not null,worker_id text not null,lease_until timestamptz not null,
 attempts integer not null check(attempts>0),next_at timestamptz not null,
 created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp()
);
create index ai_private_recovery_due_idx on ai_private_recovery_jobs(scope_hash,state,next_at);
create function guard_ai_private_recovery_job() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' then raise exception 'AI_PRIVATE_RECOVERY_IMMUTABLE'; end if;
 if not exists(select 1 from ai_agent_submissions s join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
   where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id and s.scope_hash=NEW.scope_hash
   and j.attempt_count=NEW.attempt_count and j.provider_invoked and j.mode='live') then raise exception 'AI_PRIVATE_RECOVERY_BINDING_INVALID'; end if;
 if TG_OP='INSERT' then
   if NEW.state<>'leased' or NEW.attempts<>1 then raise exception 'AI_PRIVATE_RECOVERY_STATE_INVALID'; end if;
   NEW.created_at=clock_timestamp();
 else
   if row(NEW.generation_id,NEW.user_id,NEW.scope_hash,NEW.attempt_count,NEW.created_at) is distinct from row(OLD.generation_id,OLD.user_id,OLD.scope_hash,OLD.attempt_count,OLD.created_at)
     or OLD.state in('completed','needs_review') then raise exception 'AI_PRIVATE_RECOVERY_IMMUTABLE'; end if;
   if NEW.state='leased' then
     if OLD.next_at>clock_timestamp() or (OLD.state='leased' and OLD.lease_until>clock_timestamp()) or NEW.token=OLD.token or NEW.attempts<>OLD.attempts+1
       then raise exception 'AI_PRIVATE_RECOVERY_LEASE_INVALID'; end if;
   elsif OLD.state<>'leased' or OLD.lease_until<=clock_timestamp() or row(NEW.token,NEW.worker_id,NEW.lease_until,NEW.attempts) is distinct from row(OLD.token,OLD.worker_id,OLD.lease_until,OLD.attempts)
     then raise exception 'AI_PRIVATE_RECOVERY_LEASE_INVALID'; end if;
 end if;
 if NEW.state='leased' and (NEW.lease_until<=clock_timestamp() or NEW.lease_until>clock_timestamp()+interval '901 seconds') then raise exception 'AI_PRIVATE_RECOVERY_LEASE_INVALID'; end if;
 if NEW.state='retry_wait' and NEW.next_at<clock_timestamp()+interval '59 seconds' then raise exception 'AI_PRIVATE_RECOVERY_BACKOFF_INVALID'; end if;
 if NEW.state='completed' and not exists(select 1 from ai_generation_jobs j join ai_private_results r on r.generation_id=j.id
   join ai_agent_private_receipts a on a.generation_id=j.id where j.id=NEW.generation_id and j.status='completed'
   and j.attempt_count=NEW.attempt_count and r.user_id=NEW.user_id and a.user_id=NEW.user_id)
   then raise exception 'AI_PRIVATE_RECOVERY_COMPLETION_INVALID'; end if;
 NEW.updated_at=clock_timestamp();return NEW;
end $$;
create trigger ai_private_recovery_guard before insert or update or delete on ai_private_recovery_jobs for each row execute function guard_ai_private_recovery_job();
`;
export const aiPrivateRecoveryCandidateMigration: PostgresMigration = Object.freeze({
  id: "0100_ai_private_recovery_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
