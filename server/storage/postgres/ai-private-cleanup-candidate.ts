import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

const sql = `
create view ai_private_cleanup_sources as
 with objects as (
  select p.generation_id,p.user_id,p.sha256,p.content_type,p.expires_at from ai_private_publications p
  union all
  select r.generation_id,r.user_id,r.sha256,r.content_type,r.expires_at from ai_private_results r
   where r.object_key is not null and not exists(select 1 from ai_private_publications p where p.generation_id=r.generation_id)
 ) select o.generation_id,o.user_id,
 'ai-private-results/'||o.user_id::text||'/'||o.generation_id::text||'/'||o.sha256||'.'||case o.content_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' else 'webp' end as object_key,
 (case when r.state='revoked' then least(r.revoked_at,o.expires_at) else o.expires_at end)+interval '60 seconds' as eligible_at
 from objects o join ai_generation_jobs j on j.id=o.generation_id and j.user_id=o.user_id
 left join ai_private_results r on r.generation_id=o.generation_id and r.user_id=o.user_id
 where (r.state='revoked' or o.expires_at<=clock_timestamp())
 and not (j.status='processing' and j.lease_until>clock_timestamp());
create table ai_private_cleanup_jobs (
 generation_id uuid primary key references ai_generation_jobs(id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict, object_key text not null unique,
 state text not null check(state in('leased','retry','absence_observed')),
 token uuid not null,worker_id text not null,lease_until timestamptz not null,
 attempts integer not null check(attempts>0),next_at timestamptz not null,
 absent_observed_at timestamptz,created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp()
);
create index ai_private_cleanup_due_idx on ai_private_cleanup_jobs(next_at,lease_until);
create function guard_ai_private_cleanup_job() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' then raise exception 'AI_PRIVATE_CLEANUP_IMMUTABLE'; end if;
 if not exists(select 1 from ai_private_cleanup_sources s where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id
   and s.object_key=NEW.object_key and s.eligible_at<=clock_timestamp()) then raise exception 'AI_PRIVATE_CLEANUP_NOT_ELIGIBLE'; end if;
 if TG_OP='INSERT' then
   if NEW.state<>'leased' or NEW.attempts<>1 or NEW.absent_observed_at is not null then raise exception 'AI_PRIVATE_CLEANUP_STATE_INVALID'; end if;
   NEW.created_at=clock_timestamp();
 else
   if row(NEW.generation_id,NEW.user_id,NEW.object_key,NEW.created_at) is distinct from row(OLD.generation_id,OLD.user_id,OLD.object_key,OLD.created_at)
    then raise exception 'AI_PRIVATE_CLEANUP_IMMUTABLE'; end if;
   if NEW.state='leased' then
     if OLD.next_at>clock_timestamp() or (OLD.state='leased' and OLD.lease_until>clock_timestamp()) or NEW.token=OLD.token or NEW.attempts<>OLD.attempts+1
      or NEW.absent_observed_at is distinct from OLD.absent_observed_at then raise exception 'AI_PRIVATE_CLEANUP_LEASE_INVALID'; end if;
   else
     if OLD.state<>'leased' or OLD.lease_until<=clock_timestamp() or row(NEW.token,NEW.worker_id,NEW.lease_until,NEW.attempts) is distinct from row(OLD.token,OLD.worker_id,OLD.lease_until,OLD.attempts)
      then raise exception 'AI_PRIVATE_CLEANUP_LEASE_INVALID'; end if;
     if NEW.next_at<clock_timestamp()+interval '59 seconds' then raise exception 'AI_PRIVATE_CLEANUP_BACKOFF_INVALID'; end if;
     NEW.absent_observed_at=case when NEW.state='absence_observed' then clock_timestamp() else OLD.absent_observed_at end;
   end if;
 end if;
 if NEW.state='leased' and (NEW.lease_until<=clock_timestamp() or NEW.lease_until>clock_timestamp()+interval '901 seconds') then raise exception 'AI_PRIVATE_CLEANUP_LEASE_INVALID'; end if;
 NEW.updated_at=clock_timestamp();return NEW;
end $$;
create trigger ai_private_cleanup_guard before insert or update or delete on ai_private_cleanup_jobs for each row execute function guard_ai_private_cleanup_job();
`;
export const aiPrivateCleanupCandidateMigration: PostgresMigration = Object.freeze({
  id: "0099_ai_private_cleanup_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
