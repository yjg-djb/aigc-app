import { createHash } from "node:crypto";
import type { PostgresMigration } from "./migrations.ts";
import type { QueryExecutor } from "../../core/database.ts";

const sql=`
create table ai_confirmed_design_sources (
 generation_id uuid primary key references ai_agent_private_receipts(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 project_id uuid not null, task_id uuid not null, task_version integer not null check(task_version>0),
 brief_json text not null check(octet_length(brief_json)<=262144 and jsonb_typeof(brief_json::jsonb)='object'),
 identity_json text not null check(octet_length(identity_json)<=131072 and jsonb_typeof(identity_json::jsonb)='object'),
 identity_sha256 text not null check(identity_sha256 ~ '^[a-f0-9]{64}$'),
 asset_sha256 text not null check(asset_sha256 ~ '^[a-f0-9]{64}$'),
 quality_review_id text not null check(quality_review_id ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'),
 created_at timestamptz not null default clock_timestamp(),
 check((brief_json::jsonb->'identity_fingerprint'=identity_json::jsonb) is true)
);
create table ai_design_confirmations (
 id uuid primary key, user_id uuid not null references profiles(id) on delete restrict,
 generation_id uuid not null references ai_confirmed_design_sources(generation_id) on delete restrict,
 idempotency_key uuid not null, request_fingerprint text not null check(request_fingerprint ~ '^[a-f0-9]{64}$'),
 confirmed_at timestamptz not null default clock_timestamp(),unique(user_id,idempotency_key)
);
create function guard_confirmed_design_source() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_DESIGN_SOURCE_IMMUTABLE'; end if;
 if not exists(select 1 from ai_agent_submissions s join ai_agent_private_receipts a on a.generation_id=s.generation_id and a.user_id=s.user_id
   join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
   join ai_private_results r on r.generation_id=j.id and r.user_id=j.user_id
   join profiles p on p.id=j.user_id
   where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id and s.project_id=NEW.project_id and s.task_id=NEW.task_id
   and s.state='bound' and j.status='completed' and p.account_status='active' and r.state='active' and r.expires_at>clock_timestamp()
   and r.sha256=NEW.asset_sha256 and a.receipt->>'sha256'=NEW.asset_sha256)
 then raise exception 'AI_DESIGN_SOURCE_BINDING_INVALID'; end if;
 return NEW;
end $$;
create trigger confirmed_design_source_guard before insert or update or delete on ai_confirmed_design_sources for each row execute function guard_confirmed_design_source();
create function guard_design_confirmation() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_DESIGN_CONFIRMATION_IMMUTABLE'; end if;
 if not exists(select 1 from ai_confirmed_design_sources s join ai_private_results r on r.generation_id=s.generation_id and r.user_id=s.user_id
 join profiles p on p.id=s.user_id where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id and r.state='active'
 and r.expires_at>clock_timestamp() and p.account_status='active') then raise exception 'AI_DESIGN_CONFIRMATION_UNAVAILABLE'; end if;
 NEW.confirmed_at=clock_timestamp();return NEW;
end $$;
create trigger design_confirmation_guard before insert or update or delete on ai_design_confirmations for each row execute function guard_design_confirmation();
`;
export const confirmedDesignCandidateMigration:PostgresMigration=Object.freeze({id:"0103_confirmed_design_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
  async up(tx:QueryExecutor){await tx.query(sql);}});
