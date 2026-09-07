import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

// Explicit candidate only; the frozen main runtime migration manifest remains unchanged.
const sql = `
create table ai_private_results (
 generation_id uuid primary key references ai_generation_jobs(id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 state text not null check(state in('active','revoked')),
 object_key text unique, sha256 text, byte_length integer, content_type text, expires_at timestamptz,
 created_at timestamptz not null default clock_timestamp(), revoked_at timestamptz,
 check((state='revoked')=(revoked_at is not null)),
 check(((object_key is null and sha256 is null and byte_length is null and content_type is null and expires_at is null and state='revoked') or
  (sha256 ~ '^[a-f0-9]{64}$' and byte_length between 1 and 8388608 and content_type in('image/png','image/jpeg','image/webp') and expires_at is not null
   and object_key='ai-private-results/'||user_id::text||'/'||generation_id::text||'/'||sha256||'.'||case content_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' else 'webp' end)) is true)
);
create index ai_private_result_expiry_idx on ai_private_results(expires_at) where state='active';
create function guard_ai_private_result() returns trigger language plpgsql as $$
begin
 if TG_OP='DELETE' then raise exception 'AI_PRIVATE_RESULT_TOMBSTONE_REQUIRED'; end if;
 if TG_OP='INSERT' then
  if not exists(select 1 from ai_generation_jobs j join profiles p on p.id=j.user_id where j.id=NEW.generation_id and j.user_id=NEW.user_id and p.account_status='active')
   then raise exception 'AI_PRIVATE_RESULT_OWNER_INVALID'; end if;
  if NEW.state='active' and (NEW.expires_at<=clock_timestamp() or not exists(select 1 from ai_generation_jobs j where j.id=NEW.generation_id and j.user_id=NEW.user_id
    and j.status='completed' and j.image_url='/api/ai/private-results/'||j.id::text||'/content' and j.storage_path=NEW.object_key))
   then raise exception 'AI_PRIVATE_RESULT_BINDING_INVALID'; end if;
  NEW.created_at=clock_timestamp();
  if NEW.state='revoked' then NEW.revoked_at=clock_timestamp(); end if;
  return NEW;
 end if;
 if row(NEW.generation_id,NEW.user_id,NEW.object_key,NEW.sha256,NEW.byte_length,NEW.content_type,NEW.expires_at,NEW.created_at)
   is distinct from row(OLD.generation_id,OLD.user_id,OLD.object_key,OLD.sha256,OLD.byte_length,OLD.content_type,OLD.expires_at,OLD.created_at)
   or OLD.state='revoked' or NEW.state<>'revoked' then raise exception 'AI_PRIVATE_RESULT_IMMUTABLE'; end if;
 NEW.revoked_at=clock_timestamp();
 return NEW;
end $$;
create trigger ai_private_result_guard before insert or update or delete on ai_private_results for each row execute function guard_ai_private_result();
`;
export const aiPrivateResultCandidateMigration: PostgresMigration = Object.freeze({
  id: "0096_ai_private_result_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(transaction: QueryExecutor) { await transaction.query(sql); },
});
