import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql = `
alter table ai_agent_safety_reviews drop constraint ai_agent_safety_reviews_purpose_check;
alter table ai_agent_safety_reviews add constraint ai_agent_safety_reviews_purpose_check check(purpose in ('asset','probe','company_asset'));
create table ai_agent_company_assets (
 id uuid primary key, user_id uuid not null references profiles(id) on delete restrict,
 source_json text not null check(octet_length(source_json)<=4096),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'), object_key text not null unique,
 byte_length integer not null check(byte_length between 16 and 7000000), content_type text not null check(content_type in ('image/png','image/jpeg','image/webp')),
 storage_identity text not null, rights_ref text not null check(rights_ref ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
 expires_at timestamptz not null, state text not null check(state in ('prepared','writing','available','revoked')),
 review_data_id text references ai_agent_safety_reviews(data_id), created_at timestamptz not null default clock_timestamp(),
 cleanup_token uuid, cleanup_after timestamptz not null default clock_timestamp(), last_absence_at timestamptz,
 check(state not in ('writing','available') or review_data_id is not null)
);
create function guard_agent_company_asset() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' then raise exception 'AI_COMPANY_ASSET_IMMUTABLE'; end if;
 if TG_OP='INSERT' then
  if NEW.state<>'prepared' or NEW.review_data_id is not null or NEW.expires_at<=clock_timestamp()
   then raise exception 'AI_COMPANY_ASSET_INPUT_INVALID'; end if;
  NEW.created_at:=clock_timestamp(); return NEW;
 end if;
 if (to_jsonb(NEW)-array['state','review_data_id','cleanup_token','cleanup_after','last_absence_at']) is distinct from
    (to_jsonb(OLD)-array['state','review_data_id','cleanup_token','cleanup_after','last_absence_at'])
  or (NEW.state<>OLD.state and not ((OLD.state='prepared' and NEW.state='writing') or (OLD.state='writing' and NEW.state='available') or NEW.state='revoked'))
  or (NEW.review_data_id is distinct from OLD.review_data_id and not (OLD.state='prepared' and NEW.state='writing' and OLD.review_data_id is null))
  then raise exception 'AI_COMPANY_ASSET_IMMUTABLE'; end if;
 if NEW.state='writing' and OLD.state='prepared' and not exists(select 1 from ai_agent_safety_reviews r
   where r.data_id=NEW.review_data_id and r.purpose='company_asset' and r.state='completed' and r.decision='allow'
   and r.sha256=NEW.sha256 and r.input_sha256=encode(sha256(convert_to(NEW.source_json,'UTF8')),'hex'))
  then raise exception 'AI_COMPANY_ASSET_REVIEW_REQUIRED'; end if;
 return NEW;
end $$;
create trigger agent_company_asset_guard before insert or update or delete on ai_agent_company_assets for each row execute function guard_agent_company_asset();
create index agent_company_asset_cleanup on ai_agent_company_assets(cleanup_after);
alter table ai_agent_system_models alter column generation_id drop not null;
alter table ai_agent_system_models add column company_asset_id uuid references ai_agent_company_assets(id) on delete restrict;
alter table ai_agent_system_models add constraint agent_model_source_kind check(num_nonnulls(generation_id,company_asset_id)=1);
alter table ai_agent_media_grants alter column generation_id drop not null;
alter table ai_agent_media_grants add column company_asset_id uuid references ai_agent_company_assets(id) on delete restrict;
alter table ai_agent_media_grants add constraint agent_grant_source_kind check(num_nonnulls(generation_id,company_asset_id)=1 and (company_asset_id is null or model_id is not null));
create view ai_agent_media_sources as
 select r.user_id,r.generation_id,null::uuid as company_asset_id,r.object_key,r.sha256,r.byte_length,r.content_type,r.storage_identity,r.expires_at,null::text as rights_ref
 from ai_private_results r join profiles p on p.id=r.user_id join ai_generation_jobs j on j.id=r.generation_id and j.user_id=r.user_id
 where r.state='active' and r.expires_at>clock_timestamp() and p.account_status='active' and j.status='completed'
 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
 union all
 select a.user_id,null::uuid,a.id,a.object_key,a.sha256,a.byte_length,a.content_type,a.storage_identity,a.expires_at,a.rights_ref
 from ai_agent_company_assets a join profiles p on p.id=a.user_id join ai_agent_safety_reviews r on r.data_id=a.review_data_id
 where a.state='available' and a.expires_at>clock_timestamp() and p.account_status='active'
 and r.state='completed' and r.decision='allow' and r.purpose='company_asset' and r.sha256=a.sha256
 and r.input_sha256=encode(sha256(convert_to(a.source_json,'UTF8')),'hex');
create table ai_agent_company_imports (batch_id uuid primary key,owner_id uuid not null references profiles(id),
 plan_sha256 text not null check(plan_sha256 ~ '^[a-f0-9]{64}$'),created_at timestamptz not null default clock_timestamp());
create function guard_agent_company_import() returns trigger language plpgsql as $$begin raise exception 'AI_COMPANY_IMPORT_IMMUTABLE'; end $$;
create trigger agent_company_import_guard before update or delete on ai_agent_company_imports for each row execute function guard_agent_company_import();
`;
export const agentCompanyAssetCandidateMigration: PostgresMigration = Object.freeze({ id: "0113_agent_company_asset_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(database: QueryExecutor) { await database.query(sql); } });
