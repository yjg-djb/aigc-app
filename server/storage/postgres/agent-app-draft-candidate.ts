import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql = `
create table ai_agent_app_drafts (
 id uuid primary key,
 user_id uuid not null references profiles(id) on delete cascade,
 fingerprint text not null check (fingerprint ~ '^[a-f0-9]{64}$'),
 command_json text not null check (octet_length(command_json) <= 65536),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp() + interval '7 days'
);
create index ai_agent_app_draft_history on ai_agent_app_drafts(user_id,created_at desc,id desc);
create index ai_agent_app_draft_expiry on ai_agent_app_drafts(expires_at);
`;
export const agentAppDraftCandidateMigration: PostgresMigration = Object.freeze({
  id: "0115_agent_app_draft_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
