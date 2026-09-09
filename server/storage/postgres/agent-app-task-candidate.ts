import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Explicit candidate after 0107. Admission owns a route before the job is visible to workers.
const sql = `
create table ai_agent_app_tasks (
 generation_id uuid primary key references ai_generation_jobs(id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict, project_id uuid not null,
 agent text not null check(agent in ('creative','display')), scope_hash text not null check(scope_hash ~ '^[a-f0-9]{64}$'),
 request_fingerprint text not null check(request_fingerprint ~ '^[a-f0-9]{64}$'),
 claim_worker text, next_check_at timestamptz not null default clock_timestamp(),
 reason text check(reason in ('AI_AGENT_RECEIPT_PENDING','AI_AGENT_EXECUTION_RECOVERY_REQUIRED','AI_AGENT_UPSTREAM_FAILED','AI_AGENT_INPUT_REVIEW_REQUIRED','AI_AGENT_CONTENT_REVIEW_REQUIRED','AI_AGENT_DESIGN_METADATA_REQUIRED')),
 created_at timestamptz not null default clock_timestamp()
);
create index ai_agent_app_task_due on ai_agent_app_tasks(agent,next_check_at,generation_id);
create function guard_agent_app_task() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' then raise exception 'AI_AGENT_ROUTE_IMMUTABLE'; end if;
 if TG_OP='UPDATE' then
  if row(NEW.generation_id,NEW.user_id,NEW.project_id,NEW.agent,NEW.scope_hash,NEW.request_fingerprint,NEW.created_at)
   is distinct from row(OLD.generation_id,OLD.user_id,OLD.project_id,OLD.agent,OLD.scope_hash,OLD.request_fingerprint,OLD.created_at)
   then raise exception 'AI_AGENT_ROUTE_IMMUTABLE'; end if;
  return NEW;
 end if;
 if not exists(select 1 from ai_generation_jobs j join profiles p on p.id=j.user_id
  join ai_credit_reservations c on c.generation_id=j.id and c.user_id=j.user_id and c.attempt_count=1
  where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and p.account_status='active'
   and j.status='queued' and j.attempt_count=0 and not j.provider_invoked and j.mode='live'
   and j.kind=case when NEW.agent='creative' then 'product' else 'scene' end and j.input_fingerprint=NEW.request_fingerprint
   and c.status='reserved' and c.credits=j.estimated_credits and c.price_version=j.billing_price_version
   and (j.input ? (NEW.agent||'_agent')) and NEW.claim_worker is null and NEW.reason is null)
 then raise exception 'AI_AGENT_ROUTE_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger agent_app_task_guard before insert or update or delete on ai_agent_app_tasks for each row execute function guard_agent_app_task();
create function guard_agent_routed_generation() returns trigger language plpgsql as $$
declare route ai_agent_app_tasks%rowtype;
begin
 select * into route from ai_agent_app_tasks where generation_id=OLD.id;
 if not found then return NEW; end if;
 if row(NEW.user_id,NEW.project_id,NEW.kind,NEW.input,NEW.prompt,NEW.input_fingerprint,NEW.provider,NEW.model,NEW.mode,NEW.estimated_credits,NEW.billing_price_version)
  is distinct from row(OLD.user_id,OLD.project_id,OLD.kind,OLD.input,OLD.prompt,OLD.input_fingerprint,OLD.provider,OLD.model,OLD.mode,OLD.estimated_credits,OLD.billing_price_version)
 then raise exception 'AI_AGENT_ROUTE_IMMUTABLE'; end if;
 if OLD.status='completed' and row(NEW.image_url,NEW.storage_path) is distinct from row(OLD.image_url,OLD.storage_path)
 then raise exception 'AI_AGENT_PRIVATE_RESULT_IMMUTABLE'; end if;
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
create trigger agent_routed_generation_guard before update on ai_generation_jobs for each row execute function guard_agent_routed_generation();
create function check_agent_app_completion() returns trigger language plpgsql as $$
begin
 if NEW.status='completed' and exists(select 1 from ai_agent_app_tasks where generation_id=NEW.id)
  and not exists(select 1 from ai_private_publications p join ai_private_results r on r.generation_id=p.generation_id and r.user_id=p.user_id
   join ai_agent_app_tasks a on a.generation_id=p.generation_id
   where p.generation_id=NEW.id and p.user_id=NEW.user_id and p.attempt_count=NEW.attempt_count
    and r.sha256=p.sha256 and r.byte_length=p.byte_length and r.content_type=p.content_type and r.expires_at=p.expires_at
    and r.storage_identity=p.storage_identity and r.object_key=NEW.storage_path
    and NEW.image_url='/api/ai/private-results/'||NEW.id::text||'/content'
    and (a.agent='display' or exists(select 1 from ai_agent_private_receipts receipt where receipt.generation_id=NEW.id and receipt.attempt_count=NEW.attempt_count)))
 then raise exception 'AI_AGENT_PRIVATE_COMMIT_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger agent_app_completion after update on ai_generation_jobs deferrable initially deferred for each row execute function check_agent_app_completion();
create function guard_agent_routed_submission() returns trigger language plpgsql as $$
declare route ai_agent_app_tasks%rowtype;
begin
 select * into route from ai_agent_app_tasks where generation_id=NEW.generation_id;
 if not found then return NEW; end if;
 if route.agent<>TG_ARGV[0] or route.scope_hash<>NEW.scope_hash or NEW.idempotency_key<>NEW.generation_id
 then raise exception 'AI_AGENT_ROUTE_SUBMISSION_CONFLICT'; end if;
 if route.agent='creative' and not exists(select 1 from ai_generation_jobs j where j.id=NEW.generation_id
  and NEW.request_body::jsonb=((j.input->'creative_agent')-'idempotency_key')||jsonb_build_object('user_id',NEW.user_id::text))
 then raise exception 'AI_AGENT_ROUTE_COMMAND_CONFLICT'; end if;
 return NEW;
end $$;
create trigger agent_routed_creative_submission_guard before insert on ai_agent_submissions for each row execute function guard_agent_routed_submission('creative');
create trigger agent_routed_display_submission_guard before insert on ai_display_agent_submissions for each row execute function guard_agent_routed_submission('display');
`;
export const agentAppTaskCandidateMigration: PostgresMigration = Object.freeze({ id: "0108_agent_app_task_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); } });
