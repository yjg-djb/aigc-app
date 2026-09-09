import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql = `
create table ai_agent_system_models (
 id uuid primary key, title text not null check(length(title) between 1 and 120),
 approval_ref text not null check(approval_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
 source_user_id uuid not null references profiles(id) on delete restrict,
 generation_id uuid not null references ai_private_results(generation_id) on delete restrict,
 source_json text not null check(octet_length(source_json)<=4096),
 state text not null check(state in ('approved','revoked')),
 created_at timestamptz not null default clock_timestamp()
);
create function guard_agent_system_model() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' then raise exception 'AI_AGENT_MODEL_IMMUTABLE'; end if;
 if TG_OP='UPDATE' and ((to_jsonb(NEW)-'state') is distinct from (to_jsonb(OLD)-'state')
  or OLD.state<>'approved' or NEW.state<>'revoked') then raise exception 'AI_AGENT_MODEL_IMMUTABLE'; end if;
 return NEW;
end $$;
create trigger agent_system_model_guard before update or delete on ai_agent_system_models for each row execute function guard_agent_system_model();
create table ai_agent_media_grants (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 viewer_id uuid not null references profiles(id) on delete restrict,
 source_user_id uuid not null references profiles(id) on delete restrict,
 generation_id uuid not null references ai_private_results(generation_id) on delete restrict,
 source_json text not null check(octet_length(source_json)<=4096),
 model_id uuid references ai_agent_system_models(id) on delete restrict,
 expires_at timestamptz not null, created_at timestamptz not null default clock_timestamp(),
 check(model_id is not null or viewer_id=source_user_id)
);
create index agent_media_grant_expiry on ai_agent_media_grants(expires_at);
create function guard_agent_media_grant() returns trigger language plpgsql as $$begin
 if TG_OP='UPDATE' then raise exception 'AI_AGENT_MEDIA_IMMUTABLE'; end if;
 if TG_OP='DELETE' then
  if OLD.expires_at>clock_timestamp() then raise exception 'AI_AGENT_MEDIA_IMMUTABLE'; end if;
  return OLD;
 end if;
 if NEW.expires_at<=clock_timestamp() or NEW.expires_at>clock_timestamp()+interval '1 hour'
  then raise exception 'AI_AGENT_MEDIA_EXPIRY_INVALID'; end if;
 NEW.created_at:=clock_timestamp(); return NEW;
end $$;
create trigger agent_media_grant_guard before insert or update or delete on ai_agent_media_grants for each row execute function guard_agent_media_grant();
`;
export const agentAppMediaCandidateMigration: PostgresMigration = Object.freeze({
  id: "0111_agent_app_media_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(database: QueryExecutor) { await database.query(sql); },
});
