import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql=`
create table ai_display_publications (
 generation_id uuid primary key references ai_display_agent_submissions(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 manifest_json text not null check(octet_length(manifest_json)<=16384 and jsonb_typeof(manifest_json::jsonb)='object'),
 state text not null check(state in ('prepared','publishing','published')),
 created_at timestamptz not null default clock_timestamp()
);
create view ai_display_publication_objects as
 select d.generation_id,d.user_id,d.state,
  (a->>'assetId')::uuid as asset_id,a->>'kind' as kind,a->>'sha256' as sha256,(a->>'byteLength')::integer as byte_length,
  a->>'contentType' as content_type,(a->>'expiresAt')::timestamptz as expires_at,a->>'storageIdentity' as storage_identity,
  'ai-private-results/'||d.user_id::text||'/'||d.generation_id::text||'/'||(a->>'sha256')||'.'||
   case a->>'contentType' when 'image/png' then 'png' when 'image/jpeg' then 'jpg' else 'webp' end as object_key,
  (a->>'assetId')=(d.manifest_json::jsonb->>'primaryAssetId') as is_primary
 from ai_display_publications d cross join lateral jsonb_array_elements(d.manifest_json::jsonb->'assets') a;
create function guard_display_publication() returns trigger language plpgsql as $$
declare m jsonb; expected jsonb;
begin
 if TG_OP='DELETE' then raise exception 'AI_DISPLAY_PUBLICATION_IMMUTABLE'; end if;
 if TG_OP='UPDATE' then
  if row(NEW.generation_id,NEW.user_id,NEW.manifest_json,NEW.created_at) is distinct from row(OLD.generation_id,OLD.user_id,OLD.manifest_json,OLD.created_at)
   then raise exception 'AI_DISPLAY_PUBLICATION_IMMUTABLE'; end if;
  if not ((OLD.state='prepared' and NEW.state='publishing') or (OLD.state='publishing' and NEW.state='published'))
   then raise exception 'AI_DISPLAY_PUBLICATION_TRANSITION_INVALID'; end if;
  return NEW;
 end if;
 if NEW.state<>'prepared' then raise exception 'AI_DISPLAY_PUBLICATION_TRANSITION_INVALID'; end if;
 m=NEW.manifest_json::jsonb;
 select s.intent_json::jsonb->'selection'->'outputs' into expected from ai_display_agent_submissions s
  join ai_private_publications p on p.generation_id=s.generation_id and p.user_id=s.user_id
  join ai_generation_jobs j on j.id=s.generation_id and j.user_id=s.user_id
  where s.generation_id=NEW.generation_id and s.user_id=NEW.user_id and s.state='bound'
   and j.status='processing' and j.provider_invoked and j.attempt_count=p.attempt_count and j.lease_until>clock_timestamp()
   and m->>'generationId'=s.generation_id::text and m->>'userId'=s.user_id::text and m->>'projectId'=s.project_id::text
   and m->>'taskId'=s.task_id::text and (m->>'taskVersion')::integer>=3
   and m->>'scopeHash'=s.scope_hash and m->>'requestFingerprint'=s.request_fingerprint
   and exists(select 1 from jsonb_array_elements(m->'assets') a where a->>'assetId'=m->>'primaryAssetId'
     and a->>'sha256'=p.sha256 and (a->>'byteLength')::integer=p.byte_length and a->>'contentType'=p.content_type
     and (a->>'expiresAt')::timestamptz=p.expires_at and a->>'storageIdentity'=p.storage_identity);
 if expected is null or jsonb_array_length(m->'assets') not between 1 and 3
  or (select jsonb_agg(kind order by kind) from jsonb_array_elements_text(expected) kind)
     is distinct from (select jsonb_agg(a->>'kind' order by a->>'kind') from jsonb_array_elements(m->'assets') a)
  or (select count(distinct a->>'assetId') from jsonb_array_elements(m->'assets') a)<>jsonb_array_length(m->'assets')
  or (select count(distinct a->>'sha256') from jsonb_array_elements(m->'assets') a)<>jsonb_array_length(m->'assets')
  or exists(select 1 from jsonb_array_elements(m->'assets') a join ai_private_publications p on p.generation_id=NEW.generation_id
    where not coalesce(a->>'generationId'=NEW.generation_id::text and a->>'userId'=NEW.user_id::text
      and a->>'storageIdentity'=p.storage_identity and (a->>'expiresAt')::timestamptz=p.expires_at
      and a->>'sha256' ~ '^[a-f0-9]{64}$' and (a->>'byteLength')::integer between 1 and 8388608
      and a->>'contentType' in ('image/png','image/jpeg','image/webp') and a->>'safetyReviewId' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$'
      and a->>'safetyPolicy' ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$',false))
 then raise exception 'AI_DISPLAY_PUBLICATION_BINDING_INVALID'; end if;
 return NEW;
end $$;
create trigger display_publication_guard before insert or update or delete on ai_display_publications for each row execute function guard_display_publication();
create function check_display_publication_commit() returns trigger language plpgsql as $$
begin
 if exists(select 1 from ai_display_publications d join ai_generation_jobs j on j.id=d.generation_id
  where d.generation_id=NEW.generation_id and (d.state='publishing' or (d.state='published' and j.status<>'completed')))
 then raise exception 'AI_DISPLAY_PUBLICATION_COMMIT_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger display_publication_commit after insert or update on ai_display_publications
 deferrable initially deferred for each row execute function check_display_publication_commit();
create or replace function guard_display_generation_terminal() returns trigger language plpgsql as $$
begin
 if not exists(select 1 from ai_display_agent_submissions where generation_id=OLD.id) then return NEW; end if;
 if row(NEW.attempt_count,NEW.project_id,NEW.user_id,NEW.input,NEW.estimated_credits,NEW.billing_price_version,NEW.kind,NEW.provider,NEW.model,NEW.mode)
  is distinct from row(OLD.attempt_count,OLD.project_id,OLD.user_id,OLD.input,OLD.estimated_credits,OLD.billing_price_version,OLD.kind,OLD.provider,OLD.model,OLD.mode)
 then raise exception 'AI_DISPLAY_RESULT_AUTHORITY_REQUIRED'; end if;
 if NEW.status is distinct from OLD.status and not (
  OLD.status='processing' and NEW.status='completed' and exists(select 1 from ai_display_publication_objects a
   where a.generation_id=NEW.id and a.user_id=NEW.user_id and a.is_primary and a.state='publishing'
    and a.object_key=NEW.storage_path and NEW.image_url='/api/ai/private-results/'||NEW.id::text||'/content'
    and a.expires_at>clock_timestamp())) then raise exception 'AI_DISPLAY_RESULT_AUTHORITY_REQUIRED'; end if;
 return NEW;
end $$;
`;
export const displayAgentResultCandidateMigration:PostgresMigration=Object.freeze({id:"0105_display_agent_result_candidate",checksum:createHash("sha256").update(sql).digest("hex"),
 async up(tx:QueryExecutor){await tx.query(sql);}});
