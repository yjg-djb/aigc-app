import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql=`
-- The primary image retains the existing private-result cleanup authority.
create view ai_display_cleanup_sources as
 select a.generation_id,a.user_id,a.object_key,a.storage_identity,
  (case when r.state='revoked' then least(r.revoked_at,a.expires_at) else a.expires_at end)+interval '60 seconds' as eligible_at
 from ai_display_publication_objects a join ai_generation_jobs j on j.id=a.generation_id and j.user_id=a.user_id
 left join ai_private_results r on r.generation_id=a.generation_id and r.user_id=a.user_id
 where not a.is_primary and (r.state='revoked' or a.expires_at<=clock_timestamp())
  and not(j.status='processing' and j.lease_until>clock_timestamp());
create table ai_display_cleanup_jobs (
 object_key text primary key,generation_id uuid not null references ai_display_publications(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,storage_identity text not null check(storage_identity ~ '^s3-v1:[a-f0-9]{64}$'),
 state text not null check(state in ('leased','retry','absence_observed')),token uuid not null unique,worker_id text not null,
 lease_until timestamptz not null,attempts integer not null check(attempts>0),next_at timestamptz not null,
 absent_observed_at timestamptz,created_at timestamptz not null default clock_timestamp()
);
create index display_cleanup_due_idx on ai_display_cleanup_jobs(next_at,lease_until);
create function guard_display_cleanup() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' then raise exception 'AI_DISPLAY_CLEANUP_IMMUTABLE'; end if;
 if not exists(select 1 from ai_display_cleanup_sources s where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id
  and s.object_key=NEW.object_key and s.storage_identity=NEW.storage_identity and s.eligible_at<=clock_timestamp())
 then raise exception 'AI_DISPLAY_CLEANUP_NOT_ELIGIBLE'; end if;
 if TG_OP='INSERT' then
  if NEW.state<>'leased' or NEW.attempts<>1 or NEW.absent_observed_at is not null then raise exception 'AI_DISPLAY_CLEANUP_TRANSITION_INVALID'; end if;
 else
  if row(NEW.generation_id,NEW.user_id,NEW.object_key,NEW.storage_identity,NEW.created_at) is distinct from row(OLD.generation_id,OLD.user_id,OLD.object_key,OLD.storage_identity,OLD.created_at)
   then raise exception 'AI_DISPLAY_CLEANUP_IMMUTABLE'; end if;
  if NEW.state='leased' then
   if OLD.next_at>clock_timestamp() or (OLD.state='leased' and OLD.lease_until>clock_timestamp()) or NEW.token=OLD.token
    or NEW.attempts<>OLD.attempts+1 or NEW.absent_observed_at is distinct from OLD.absent_observed_at then raise exception 'AI_DISPLAY_CLEANUP_LEASE_INVALID'; end if;
  else
   if OLD.state<>'leased' or OLD.lease_until<=clock_timestamp()
    or row(NEW.token,NEW.worker_id,NEW.lease_until,NEW.attempts) is distinct from row(OLD.token,OLD.worker_id,OLD.lease_until,OLD.attempts)
    or NEW.next_at<clock_timestamp()+interval '59 seconds' then raise exception 'AI_DISPLAY_CLEANUP_LEASE_INVALID'; end if;
   NEW.absent_observed_at=case when NEW.state='absence_observed' then clock_timestamp() else OLD.absent_observed_at end;
  end if;
 end if;
 if NEW.state='leased' and (NEW.lease_until<=clock_timestamp() or NEW.lease_until>clock_timestamp()+interval '901 seconds')
  then raise exception 'AI_DISPLAY_CLEANUP_LEASE_INVALID'; end if;
 return NEW;
end $$;
create trigger display_cleanup_guard before insert or update or delete on ai_display_cleanup_jobs for each row execute function guard_display_cleanup();
`;
export const displayAgentCleanupCandidateMigration:PostgresMigration=Object.freeze({id:"0106_display_agent_cleanup_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
 async up(tx:QueryExecutor){await tx.query(sql);}});
