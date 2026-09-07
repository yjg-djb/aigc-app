import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

// Durable original-object intent. Explicit candidate only; no main migration/bootstrap activation.
const sql = `
create table ai_private_publications (
 generation_id uuid primary key references ai_generation_jobs(id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 attempt_count integer not null check(attempt_count>0), provider text not null, model text not null,
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'), byte_length integer not null check(byte_length between 1 and 8388608),
 content_type text not null check(content_type in('image/png','image/jpeg','image/webp')), expires_at timestamptz not null,
 created_at timestamptz not null default clock_timestamp()
);
create function guard_ai_private_publication() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_PRIVATE_PUBLICATION_IMMUTABLE'; end if;
 if NEW.expires_at<=clock_timestamp() or not exists(select 1 from ai_generation_jobs j join profiles p on p.id=j.user_id
   where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.attempt_count=NEW.attempt_count and j.provider=NEW.provider and j.model=NEW.model
   and j.status='processing' and j.mode='live' and j.provider_invoked and j.lease_until>clock_timestamp() and p.account_status='active')
   or exists(select 1 from ai_private_results where generation_id=NEW.generation_id)
   then raise exception 'AI_PRIVATE_PUBLICATION_AUTHORITY_INVALID'; end if;
 NEW.created_at=clock_timestamp(); return NEW;
end $$;
create trigger ai_private_publication_guard before insert or update or delete on ai_private_publications for each row execute function guard_ai_private_publication();
`;
export const aiPrivatePublicationCandidateMigration: PostgresMigration = Object.freeze({
  id: "0097_ai_private_publication_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(transaction: QueryExecutor) { await transaction.query(sql); },
});
