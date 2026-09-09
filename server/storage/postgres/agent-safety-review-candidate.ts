import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";
const sql = `
create table ai_agent_safety_budgets(scope_hash text primary key check(scope_hash ~ '^[a-f0-9]{64}$'),max_calls integer not null check(max_calls between 1 and 10000));
create function guard_agent_safety_budget() returns trigger language plpgsql as $$begin raise exception 'AI_SAFETY_BUDGET_IMMUTABLE'; end $$;
create trigger agent_safety_budget_guard before update or delete on ai_agent_safety_budgets for each row execute function guard_agent_safety_budget();
create table ai_agent_safety_reviews (
 data_id text primary key check(data_id ~ '^[a-f0-9]{64}$'),scope_hash text not null references ai_agent_safety_budgets(scope_hash),
 input_sha256 text not null check(input_sha256 ~ '^[a-f0-9]{64}$'),sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 purpose text not null check(purpose in ('asset','probe')),policy_version text not null,dispatch_token uuid not null,
 state text not null check(state in ('started','completed','uncertain')),decision text check(decision in ('allow','review','block')),review_id text,
 created_at timestamptz not null default clock_timestamp(),completed_at timestamptz,
 check((state='completed' and decision is not null and review_id is not null and completed_at is not null)
   or (state<>'completed' and decision is null and review_id is null and completed_at is null)),
 unique(scope_hash,review_id)
);
create index agent_safety_scope on ai_agent_safety_reviews(scope_hash);
create function guard_agent_safety_review() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' then raise exception 'AI_SAFETY_RECEIPT_IMMUTABLE'; end if;
 if TG_OP='UPDATE' and (OLD.state<>'started' or NEW.state not in ('completed','uncertain')
   or (to_jsonb(NEW)-array['state','decision','review_id','completed_at']) is distinct from (to_jsonb(OLD)-array['state','decision','review_id','completed_at']))
 then raise exception 'AI_SAFETY_RECEIPT_IMMUTABLE'; end if;
 if NEW.state='completed' then
  if NEW.review_id !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' then raise exception 'AI_SAFETY_RECEIPT_INVALID'; end if;
  NEW.completed_at:=clock_timestamp();
 end if;
 return NEW;
end $$;
create trigger agent_safety_review_guard before update or delete on ai_agent_safety_reviews for each row execute function guard_agent_safety_review();
`;
export const agentSafetyReviewCandidateMigration: PostgresMigration = Object.freeze({ id: "0112_agent_safety_review_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(database: QueryExecutor) { await database.query(sql); } });
