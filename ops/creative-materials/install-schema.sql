BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='30s';
SET LOCAL search_path=public,pg_catalog;
SELECT pg_advisory_xact_lock(1908202633) \gset
SELECT pg_advisory_xact_lock(1908202632) \gset
SELECT pg_advisory_xact_lock(1908202610) \gset
DO $$BEGIN
 IF current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867'
 OR (SELECT system_identifier::text FROM pg_control_system())<>'7683155203019587622'
 OR (SELECT oid::text FROM pg_database WHERE datname=current_database())<>'16384'
 OR (SELECT max(id) FROM app_schema_migrations)<>'0138_designer_order_intents'
 OR (SELECT count(*) FROM designer_generation.schema_version)<>1
 OR (SELECT count(*) FROM designer_generation.schema_version WHERE version=1 AND checksum='cf1962c17feaec19a34ceafc3179986c0f688b385e4f173d34fe5da777ca29dd')<>1
 OR to_regnamespace('content_mutation_receipts') IS NOT NULL OR to_regnamespace('creative_material_internal') IS NOT NULL
 OR EXISTS(SELECT 1 FROM designer_generation.intents WHERE state='pending')
 THEN RAISE EXCEPTION 'MATERIALS_SCHEMA_BASELINE_REQUIRED'; END IF;
END$$;
LOCK TABLE public.profiles,public.creation_projects,public.content_creation_events,public.content_publication_events IN SHARE ROW EXCLUSIVE MODE;

create schema content_mutation_receipts;
create table content_mutation_receipts.schema_version(version integer primary key check(version=1),checksum text not null);
create table content_mutation_receipts.receipts(
 source_event_key text primary key,
 owner_id uuid not null references public.profiles(id) on delete cascade,
 creation_id uuid not null references public.creation_projects(id) on delete cascade,
 action text not null,
 creation_event_id uuid unique references public.content_creation_events(id) on delete cascade,
 publication_event_id uuid unique references public.content_publication_events(id) on delete cascade,
 request_intent jsonb not null,
 request_fingerprint text not null,
 event_fingerprint text not null,
 event_snapshot jsonb not null,
 response_status smallint not null,
 response_item jsonb not null,
 created_at timestamptz not null default clock_timestamp(),
 constraint receipt_action_check check(action in('create','publish','withdraw')),
 constraint receipt_event_check check((action='create' and creation_event_id is not null and publication_event_id is null and response_status=201)
  or (action in('publish','withdraw') and creation_event_id is null and publication_event_id is not null and response_status=200)),
 constraint receipt_intent_check check(jsonb_typeof(request_intent)='object' and octet_length(request_intent::text)<=131072),
 constraint receipt_fingerprint_check check(request_fingerprint ~ '^[a-f0-9]{64}$' and event_fingerprint ~ '^[a-f0-9]{64}$'),
 constraint receipt_event_snapshot_check check(jsonb_typeof(event_snapshot)='object' and octet_length(event_snapshot::text)<=131072),
 constraint receipt_response_check check(jsonb_typeof(response_item)='object' and octet_length(response_item::text)<=262144)
);
alter table content_mutation_receipts.receipts enable row level security;
create policy receipt_owner on content_mutation_receipts.receipts using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
create function content_mutation_receipts.guard_receipt() returns trigger language plpgsql security definer
 set search_path=pg_catalog,public set row_security=off as $$
declare evidence record; current_creation public.creation_projects%rowtype;
begin
 if tg_op='UPDATE' then raise exception 'CONTENT_MUTATION_RECEIPT_IMMUTABLE' using errcode='23514'; end if;
 if tg_op='DELETE' then
  -- Losing only the event must not forget the idempotency key. Parent/account
  -- erasure retains its existing cascade; RLS-hidden parents are not absent.
  if pg_trigger_depth()>1 and (
   not exists(select 1 from public.creation_projects where id=old.creation_id)
   or not exists(select 1 from public.profiles where id=old.owner_id)) then return old; end if;
  raise exception 'CONTENT_MUTATION_RECEIPT_IMMUTABLE' using errcode='23514';
 end if;
 if nullif(current_setting('app.account_id',true),'')::uuid is distinct from new.owner_id then
  raise exception 'CONTENT_MUTATION_RECEIPT_OWNER_INVALID' using errcode='23514'; end if;
 select * into current_creation from public.creation_projects where id=new.creation_id and user_id=new.owner_id;
 if not found or not exists(select 1 from public.profiles where id=new.owner_id and account_status='active') then
  raise exception 'CONTENT_MUTATION_RECEIPT_OWNER_INVALID' using errcode='23514'; end if;
 if new.action='create' then
  select creation_id,user_id actor_id,action,source_event_key,request_fingerprint,0 as to_version,'draft'::text as to_status,(to_jsonb(e) || jsonb_build_object('created_at',to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) snapshot
   into evidence from public.content_creation_events e where id=new.creation_event_id;
 else
  select creation_id,actor_id,action,source_event_key,request_fingerprint,to_version,to_status,(to_jsonb(e) || jsonb_build_object('created_at',to_char(e.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))) snapshot
   into evidence from public.content_publication_events e where id=new.publication_event_id and actor_role='consumer';
 end if;
 if not found or evidence.creation_id is distinct from new.creation_id or evidence.actor_id is distinct from new.owner_id
  or evidence.action is distinct from (case new.action when 'withdraw' then 'delete' else new.action end)
  or evidence.source_event_key is distinct from new.source_event_key
  or evidence.request_fingerprint is distinct from new.event_fingerprint
  or evidence.snapshot is distinct from new.event_snapshot
  or new.response_item->>'id' is distinct from new.creation_id::text
  or new.response_item->'publication_version' is distinct from to_jsonb(evidence.to_version)
  or new.response_item->>'publication_status' is distinct from evidence.to_status
  or new.response_item->'publication_version' is distinct from to_jsonb(current_creation.publication_version)
  or new.response_item->>'publication_status' is distinct from current_creation.publication_status
  or new.response_item->>'creation_status' is distinct from current_creation.status
  or new.response_item->>'visibility' is distinct from current_creation.visibility
  or new.response_item->>'moderation_status' is distinct from current_creation.moderation_status
  or new.response_item->'payload' is distinct from current_creation.payload then
  raise exception 'CONTENT_MUTATION_RECEIPT_BINDING_INVALID' using errcode='23514'; end if;
 if array(select jsonb_object_keys(new.response_item) order by 1) is distinct from
  array(select unnest(array['id','product_id','title','body','kind','creation_status','publication_status','moderation_status','visibility',
   'policy_decision','review_note','publication_version','cover_asset_ref','video_asset_ref','related_product_ids','published_at','created_at','updated_at','payload']) order by 1) then
  raise exception 'CONTENT_MUTATION_RECEIPT_BINDING_INVALID' using errcode='23514'; end if;
 return new;
end; $$;
create trigger receipt_guard before insert or update or delete on content_mutation_receipts.receipts
 for each row execute function content_mutation_receipts.guard_receipt();
revoke all on schema content_mutation_receipts from public;
revoke all on all tables in schema content_mutation_receipts from public;
revoke all on all functions in schema content_mutation_receipts from public;

INSERT INTO content_mutation_receipts.schema_version VALUES(1,'6f1efcea97949bc1e886bf66cd4470cd57aaab1654457518e9bb8b2ba489fedc');
-- Additive candidate schema. Apply through the existing migration runner before enabling CREATIVE_MATERIALS_ENABLED.
create table creative_materials (
 id uuid primary key, owner_id uuid not null references profiles(id) on delete restrict,
 name text not null check(length(name) between 1 and 120),
 content_type text not null check(content_type in ('image/jpeg','image/png','image/webp','video/mp4','video/quicktime')),
 byte_length integer not null check(byte_length between 16 and 52428800),
 md5 text not null check(md5 ~ '^[a-f0-9]{32}$'), sha256 text check(sha256 ~ '^[a-f0-9]{64}$'),
 object_key text not null unique, public_url text not null unique check(public_url ~ '^https://'), state text not null default 'reserved' check(state in ('reserved','ready','revoked')),
 idempotency_key uuid not null, fingerprint text not null, created_at timestamptz not null default clock_timestamp(),
 unique(owner_id,idempotency_key), check((state='ready')=(sha256 is not null) or state='revoked'),
 check(content_type like 'video/%' or byte_length<=8388608)
);
create index creative_materials_owner on creative_materials(owner_id,created_at);
create table platform_ip_materials (
 material_id uuid primary key references creative_materials(id) on delete restrict,
 title text not null check(length(title) between 1 and 120), category text not null default '',
 rights_ref text not null check(length(rights_ref) between 1 and 500),
 rights_expires_at timestamptz not null, enabled boolean not null default false
);
-- Only the platform operator may curate IP rights. There is no consumer write endpoint.
create table creative_material_previews (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 owner_id uuid not null references profiles(id),material_id uuid not null references creative_materials(id),
 expires_at timestamptz not null
);
create index creative_material_previews_expiry on creative_material_previews(expires_at);
alter table creative_materials enable row level security;
create policy creative_material_owner on creative_materials using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
alter table platform_ip_materials enable row level security;
alter table creative_material_previews enable row level security;
create policy creative_material_preview_owner on creative_material_previews using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);
-- Additive extension; does not modify the original designer migration checksum.
create or replace function guard_agent_routed_submission() returns trigger language plpgsql as $$
declare route ai_agent_app_tasks%rowtype; expected jsonb; actual jsonb; reference text; references_json jsonb;
begin
 select * into route from ai_agent_app_tasks where generation_id=NEW.generation_id;
 if not found then return NEW; end if;
 if route.agent<>TG_ARGV[0] or route.scope_hash<>NEW.scope_hash or NEW.idempotency_key<>NEW.generation_id
 then raise exception 'AI_AGENT_ROUTE_SUBMISSION_CONFLICT'; end if;
 if route.agent='creative' then
  select ((j.input->'creative_agent')-'idempotency_key')||jsonb_build_object('user_id',NEW.user_id::text)
    into expected from ai_generation_jobs j where j.id=NEW.generation_id;
  actual:=NEW.request_body::jsonb;
  if actual is distinct from expected then
   references_json:=actual->'image'->'reference_images';
   if jsonb_typeof(references_json) is distinct from 'array' or jsonb_array_length(references_json) not between 1 and 4
     or actual->'creative'->'images' is distinct from references_json
     or (select count(distinct v) from jsonb_array_elements_text(references_json) v)<>jsonb_array_length(references_json)
   then raise exception 'AI_AGENT_ROUTE_COMMAND_CONFLICT'; end if;
   for reference in select jsonb_array_elements_text(references_json) loop
     if not exists(select 1 from ai_designer_reference_grants g
       where g.generation_id=NEW.generation_id and g.owner_id=NEW.user_id and g.expires_at>clock_timestamp()
         and right(reference,43) ~ '^[A-Za-z0-9_-]{43}$'
         and g.token_sha256=encode(sha256(convert_to(right(reference,43),'UTF8')),'hex')
         and reference=g.url_prefix||right(reference,43)) then raise exception 'AI_AGENT_ROUTE_COMMAND_CONFLICT'; end if;
   end loop;
   expected:=jsonb_set(expected,'{creative,images}',references_json,true)
      ||jsonb_build_object('image',coalesce(expected->'image','{}'::jsonb)||jsonb_build_object('reference_images',references_json));
   if actual is distinct from expected then raise exception 'AI_AGENT_ROUTE_COMMAND_CONFLICT'; end if;
  end if;
 end if;
 return NEW;
end $$;


CREATE SCHEMA creative_material_internal;
CREATE TABLE creative_material_internal.schema_version(version integer primary key check(version=1),checksum text not null,guard_sha256 text not null);
INSERT INTO creative_material_internal.schema_version VALUES(1,'ca8af7e9f19826293d692242b77bb89045b6102466942398bff812e9ea48bdfc',encode(sha256(convert_to(pg_get_functiondef('guard_agent_routed_submission()'::regprocedure),'UTF8')),'hex'));
COMMIT;
SELECT 'publication-materials-installed';
