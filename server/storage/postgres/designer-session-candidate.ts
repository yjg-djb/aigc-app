import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

// Separate from the legacy demo design-session pipeline: this conversation is the
// authority used by the private Creative Agent, never the generic image worker.
const sql = `
create table ai_designer_sessions (
 id uuid primary key, user_id uuid not null references profiles(id) on delete cascade,
 create_fingerprint text not null check(create_fingerprint ~ '^[a-f0-9]{64}$'),
 template_id text not null, template jsonb not null, attributes jsonb not null,
 version integer not null default 1 check(version>0),
 design jsonb, created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 unique(id,user_id)
);
create index ai_designer_session_latest on ai_designer_sessions(user_id,template_id,updated_at desc,id desc);
create table ai_designer_allowances (
 id text primary key, maximum_calls integer not null check(maximum_calls>0), expires_at timestamptz not null,
 daily_user_limit integer not null check(daily_user_limit>0), used_calls integer not null default 0 check(used_calls>=0 and used_calls<=maximum_calls)
);
create table ai_designer_turns (
 id uuid primary key, user_id uuid not null, session_id uuid not null, expected_version integer not null check(expected_version>0),
 fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'), message text not null check(length(message) between 1 and 5000),
 attributes jsonb not null, input jsonb not null, allowance_id text not null references ai_designer_allowances(id),
 provider text not null, model text not null,
 state text not null check(state in('queued','running','completed','failed','outcome_unknown')),
 result jsonb, failure_code text, claim_token uuid, created_at timestamptz not null default clock_timestamp(),
 started_at timestamptz, finished_at timestamptz,
 foreign key(session_id,user_id) references ai_designer_sessions(id,user_id) on delete cascade,
 check ((state='queued' and claim_token is null and started_at is null and result is null and finished_at is null)
  or (state='running' and claim_token is not null and started_at is not null and result is null and finished_at is null)
  or (state='completed' and claim_token is not null and result is not null and finished_at is not null)
  or (state in('failed','outcome_unknown') and result is null and failure_code is not null and finished_at is not null))
);
create unique index ai_designer_one_pending on ai_designer_turns(session_id) where state in('queued','running');
create index ai_designer_turn_history on ai_designer_turns(session_id,created_at,id);
create table ai_designer_generations (
 id uuid primary key references ai_generation_jobs(id) on delete restrict, user_id uuid not null, session_id uuid not null,
 session_version integer not null, fingerprint text not null check(fingerprint ~ '^[a-f0-9]{64}$'),
 snapshot jsonb not null, created_at timestamptz not null default clock_timestamp(),
 foreign key(session_id,user_id) references ai_designer_sessions(id,user_id) on delete restrict
);
create trigger ai_designer_generation_immutable before update or delete on ai_designer_generations for each row execute function prevent_ai_evidence_delete();
alter table ai_designer_sessions enable row level security;
create policy ai_designer_session_owner on ai_designer_sessions using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
alter table ai_designer_turns enable row level security;
create policy ai_designer_turn_owner on ai_designer_turns using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
alter table ai_designer_generations enable row level security;
create policy ai_designer_generation_owner on ai_designer_generations using(user_id=nullif(current_setting('app.account_id',true),'')::uuid);
`;
export const designerSessionCandidateMigration: PostgresMigration = Object.freeze({
  id: "0117_designer_session_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
