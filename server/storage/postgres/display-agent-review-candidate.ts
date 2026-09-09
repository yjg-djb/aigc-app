import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Preserve the frozen general manual-task source authority. Display exceptions
// retain their own bound receipt instead of entering generic generation retries.
const sql=`
create table ai_display_result_reviews (
 generation_id uuid primary key references ai_display_agent_submissions(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,task_id uuid not null,
 attempt_count integer not null check(attempt_count>0),worker_id text not null,
 reason text not null check(reason in ('AI_DISPLAY_PARTIAL_RESULT_REQUIRES_REVIEW','AI_DISPLAY_CONTENT_REVIEW_REQUIRED')),
 state text not null default 'needs_review' check(state='needs_review'),created_at timestamptz not null default clock_timestamp()
);
create function guard_display_result_review() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_DISPLAY_REVIEW_IMMUTABLE'; end if;
 if not exists(select 1 from ai_display_agent_submissions s join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
  join profiles p on p.id=j.user_id where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id and s.task_id=NEW.task_id and s.state='bound'
  and j.status='processing' and j.provider_invoked and j.attempt_count=NEW.attempt_count and j.lease_owner=NEW.worker_id
  and j.lease_until>clock_timestamp() and p.account_status='active')
 then raise exception 'AI_DISPLAY_REVIEW_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_result_review_guard before insert or update or delete on ai_display_result_reviews for each row execute function guard_display_result_review();
create function guard_display_review_completion() returns trigger language plpgsql as $$
begin
 if NEW.status='completed' and exists(select 1 from ai_display_result_reviews r where r.generation_id=NEW.id)
 then raise exception 'AI_DISPLAY_REVIEW_PENDING'; end if;
 return NEW;
end $$;
create trigger display_review_completion_guard before update on ai_generation_jobs for each row execute function guard_display_review_completion();
`;
export const displayAgentReviewCandidateMigration:PostgresMigration=Object.freeze({id:"0107_display_agent_review_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
 async up(tx:QueryExecutor){await tx.query(sql);}});
