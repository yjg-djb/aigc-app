import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

const sql = `
alter table ai_agent_safety_reviews drop constraint ai_agent_safety_reviews_purpose_check;
alter table ai_agent_safety_reviews add constraint ai_agent_safety_reviews_purpose_check
 check(purpose in ('asset','probe','company_asset','personal_photo'));
create table ai_personal_try_on_media (
 id uuid primary key, owner_id uuid not null references profiles(id) on delete restrict,
 idempotency_key uuid not null, request_fingerprint text not null check(request_fingerprint ~ '^[a-f0-9]{64}$'),
 source_json text not null check(octet_length(source_json)<=4096 and jsonb_typeof(source_json::jsonb)='object'),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'), byte_length integer not null check(byte_length between 16 and 7000000),
 content_type text not null check(content_type in ('image/png','image/jpeg','image/webp')),
 storage_identity text not null check(storage_identity ~ '^(s3|oss)-v1:[a-f0-9]{64}$'),
 object_key text not null unique, quarantine_key text not null unique,
 created_at timestamptz not null, expires_at timestamptz not null, upload_expires_at timestamptz not null,
 consent_version text not null check(consent_version ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$'),
 consent_purpose text not null check(consent_purpose='personal_try_on'), consent_accepted_at timestamptz not null,
 review_scope_hash text not null check(review_scope_hash ~ '^[a-f0-9]{64}$'), review_policy_version text not null,
 state text not null check(state in ('uploading','reviewing','review_unknown','rejected','publishing','available','revoked')),
 claim_token uuid, review_data_id text references ai_agent_safety_reviews(data_id) on delete restrict,
 review_decision text check(review_decision in ('allow','review','block')), revoked_at timestamptz,
 cleanup_token uuid, cleanup_after timestamptz not null default clock_timestamp(), last_absence_at timestamptz,
 unique(owner_id,idempotency_key), unique(id,owner_id),
 check(expires_at>created_at and upload_expires_at>created_at and upload_expires_at<=expires_at and consent_accepted_at=created_at),
 check((state='revoked')=(revoked_at is not null)),
 check(state not in ('reviewing','review_unknown','rejected','publishing','available') or claim_token is not null),
 check((review_data_id is null)=(review_decision is null)),
 check(state not in ('publishing','available') or review_decision='allow'),
 check(state<>'rejected' or review_decision in ('block','review'))
);
create function guard_personal_try_on_media() returns trigger language plpgsql as $$
declare s jsonb; expected_suffix text;
begin
 if TG_OP='DELETE' then raise exception 'AI_PERSON_PHOTO_IMMUTABLE'; end if;
 if TG_OP='INSERT' then
  s:=NEW.source_json::jsonb;
  expected_suffix:=NEW.owner_id::text||'/'||NEW.id::text||'/'||NEW.sha256||'.'||case NEW.content_type when 'image/png' then 'png' when 'image/jpeg' then 'jpg' else 'webp' end;
  if NEW.state<>'uploading' or NEW.claim_token is not null or NEW.review_data_id is not null or NEW.review_decision is not null
   or NEW.revoked_at is not null or NEW.cleanup_token is not null or NEW.last_absence_at is not null
   or NEW.created_at>clock_timestamp()+interval '1 minute' or NEW.expires_at>NEW.created_at+interval '30 days'
   or NEW.upload_expires_at<=clock_timestamp() or NEW.upload_expires_at>NEW.created_at+interval '15 minutes'
   or NEW.object_key<>'personal-models/'||expected_suffix or NEW.quarantine_key<>'personal-model-quarantine/'||expected_suffix
   or s->>'id' is distinct from NEW.id::text or s->>'ownerId' is distinct from NEW.owner_id::text
   or s->>'idempotencyKey' is distinct from NEW.idempotency_key::text or s->>'requestFingerprint' is distinct from NEW.request_fingerprint
   or s->>'sha256' is distinct from NEW.sha256 or (s->>'byteLength')::integer is distinct from NEW.byte_length
   or s->>'contentType' is distinct from NEW.content_type or s->>'storageIdentity' is distinct from NEW.storage_identity
   or s->>'objectKey' is distinct from NEW.object_key or s->>'quarantineKey' is distinct from NEW.quarantine_key
   or (s->>'createdAt')::timestamptz is distinct from NEW.created_at or (s->>'expiresAt')::timestamptz is distinct from NEW.expires_at
   or (s->>'uploadExpiresAt')::timestamptz is distinct from NEW.upload_expires_at
   or s->>'consentVersion' is distinct from NEW.consent_version or s->>'consentPurpose' is distinct from NEW.consent_purpose
   or (s->>'consentAcceptedAt')::timestamptz is distinct from NEW.consent_accepted_at
   or s->>'reviewScopeHash' is distinct from NEW.review_scope_hash or s->>'reviewPolicyVersion' is distinct from NEW.review_policy_version
   or not exists(select 1 from profiles p where p.id=NEW.owner_id and p.account_status='active')
   then raise exception 'AI_PERSON_PHOTO_INPUT_INVALID'; end if;
  return NEW;
 end if;
 if (to_jsonb(NEW)-array['state','claim_token','review_data_id','review_decision','revoked_at','cleanup_token','cleanup_after','last_absence_at']) is distinct from
    (to_jsonb(OLD)-array['state','claim_token','review_data_id','review_decision','revoked_at','cleanup_token','cleanup_after','last_absence_at'])
  or (NEW.state<>OLD.state and not ((OLD.state='uploading' and NEW.state='reviewing') or
      (OLD.state='reviewing' and NEW.state in ('review_unknown','rejected','publishing')) or
      (OLD.state='publishing' and NEW.state='available') or NEW.state='revoked'))
  or (NEW.claim_token is distinct from OLD.claim_token and not (OLD.state='uploading' and NEW.state='reviewing' and OLD.claim_token is null and NEW.claim_token is not null))
  or ((NEW.review_data_id is distinct from OLD.review_data_id or NEW.review_decision is distinct from OLD.review_decision)
       and not (OLD.state='reviewing' and NEW.state in ('publishing','rejected') and OLD.review_data_id is null))
  or (NEW.revoked_at is distinct from OLD.revoked_at and not (OLD.revoked_at is null and NEW.state='revoked' and NEW.revoked_at is not null))
  then raise exception 'AI_PERSON_PHOTO_IMMUTABLE'; end if;
 if NEW.state in ('reviewing','rejected','publishing','available') and NEW.state<>OLD.state and
  (NEW.expires_at<=clock_timestamp() or not exists(select 1 from profiles p where p.id=NEW.owner_id and p.account_status='active'))
  then raise exception 'AI_PERSON_PHOTO_UNAVAILABLE'; end if;
 if NEW.state='reviewing' and OLD.state='uploading' and NEW.upload_expires_at<=clock_timestamp()
  then raise exception 'AI_PERSON_PHOTO_UPLOAD_CLOSED'; end if;
 if NEW.state in ('publishing','available','rejected') and not exists(select 1 from ai_agent_safety_reviews r
   where r.data_id=NEW.review_data_id and r.scope_hash=NEW.review_scope_hash and r.policy_version=NEW.review_policy_version
   and r.purpose='personal_photo' and r.state='completed' and r.decision=NEW.review_decision and r.sha256=NEW.sha256
   and r.input_sha256=encode(sha256(convert_to(NEW.source_json,'UTF8')),'hex'))
  then raise exception 'AI_PERSON_PHOTO_REVIEW_REQUIRED'; end if;
 return NEW;
end $$;
create trigger personal_try_on_media_guard before insert or update or delete on ai_personal_try_on_media
 for each row execute function guard_personal_try_on_media();
create index personal_try_on_media_cleanup on ai_personal_try_on_media(cleanup_after);
create table ai_personal_try_on_media_grants (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 photo_id uuid not null, owner_id uuid not null, source_json text not null,
 created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null,
 foreign key(photo_id,owner_id) references ai_personal_try_on_media(id,owner_id) on delete restrict
);
create function guard_personal_try_on_media_grant() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;
 if TG_OP<>'INSERT' then raise exception 'AI_PERSON_PHOTO_GRANT_IMMUTABLE'; end if;
 NEW.created_at:=clock_timestamp();
 if NEW.expires_at<=NEW.created_at or NEW.expires_at>NEW.created_at+interval '1 hour' or not exists(
   select 1 from ai_personal_try_on_media m join profiles p on p.id=m.owner_id
   where m.id=NEW.photo_id and m.owner_id=NEW.owner_id and m.source_json=NEW.source_json
   and m.state='available' and p.account_status='active' and m.expires_at>=NEW.expires_at and m.revoked_at is null)
  then raise exception 'AI_PERSON_PHOTO_GRANT_INVALID'; end if;
 return NEW;
end $$;
create trigger personal_try_on_media_grant_guard before insert or update or delete on ai_personal_try_on_media_grants
 for each row execute function guard_personal_try_on_media_grant();
create index personal_try_on_media_grants_expiry on ai_personal_try_on_media_grants(expires_at);
`;
export const tryOnPersonMediaCandidateMigration: PostgresMigration = Object.freeze({
  id: "0118_personal_try_on_media_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(database: QueryExecutor) { await database.query(sql); },
});
