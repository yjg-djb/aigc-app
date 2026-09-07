import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

// Explicit candidate evidence, never installed through the frozen runtime manifest.
const sql = `
create table ai_agent_private_receipts (
 generation_id uuid primary key references ai_private_publications(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 attempt_count integer not null check(attempt_count>0),
 receipt jsonb not null check(jsonb_typeof(receipt)='object'),
 created_at timestamptz not null default clock_timestamp()
);
create function guard_ai_agent_private_receipt() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_AGENT_PRIVATE_RECEIPT_IMMUTABLE'; end if;
 if not exists(select 1 from ai_private_publications p
   join ai_agent_submissions s on s.generation_id=p.generation_id and s.user_id=p.user_id
   join ai_agent_observations o on o.generation_id=s.generation_id and o.user_id=s.user_id
   join ai_generation_jobs j on j.id=p.generation_id and j.user_id=p.user_id
   where p.generation_id=NEW.generation_id and p.user_id=NEW.user_id and p.attempt_count=NEW.attempt_count
   and s.state='bound' and o.status='completed' and o.task_id=s.task_id and o.scope_hash=s.scope_hash
   and o.attempt_count=NEW.attempt_count and o.worker_id=j.lease_owner
   and j.status='processing' and j.attempt_count=NEW.attempt_count and j.lease_until>clock_timestamp()
   and NEW.receipt->>'generationId'=p.generation_id::text and NEW.receipt->>'userId'=p.user_id::text
   and NEW.receipt->>'taskId'=s.task_id::text and NEW.receipt->>'projectId'=s.project_id::text
   and NEW.receipt->>'scopeHash'=s.scope_hash and NEW.receipt->>'idempotencyKey'=s.idempotency_key::text
   and NEW.receipt->>'requestFingerprint'=s.request_fingerprint
   and NEW.receipt->>'sha256'=p.sha256 and (NEW.receipt->>'byteLength')::integer=p.byte_length
   and NEW.receipt->>'contentType'=p.content_type and (NEW.receipt->>'expiresAt')::timestamptz=p.expires_at
   and p.expires_at>clock_timestamp()
   and NEW.receipt->>'artifactId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
   and NEW.receipt->>'providerRequestId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
   and NEW.receipt->>'reviewId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
   and NEW.receipt->>'reviewPolicy' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$')
   then raise exception 'AI_AGENT_PRIVATE_RECEIPT_BINDING_INVALID'; end if;
 NEW.created_at=clock_timestamp(); return NEW;
end $$;
create trigger ai_agent_private_receipt_guard before insert or update or delete on ai_agent_private_receipts
 for each row execute function guard_ai_agent_private_receipt();
`;
export const creativeAgentPrivateResultCandidateMigration: PostgresMigration = Object.freeze({
  id: "0098_creative_agent_private_result_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(transaction: QueryExecutor) { await transaction.query(sql); },
});
