/** Installed with the additive designer flow migration; never changes 0117. */
export const designerReferenceSql = `
create table ai_designer_reference_grants (
 token_sha256 text primary key check(token_sha256 ~ '^[a-f0-9]{64}$'),
 owner_id uuid not null references profiles(id) on delete restrict,
 generation_id uuid not null references ai_designer_generations(id) on delete restrict,
 source_json jsonb not null check(jsonb_typeof(source_json)='object' and octet_length(source_json::text)<=32768),
 sha256 text not null check(sha256 ~ '^[a-f0-9]{64}$'),
 content_type text not null check(content_type in ('image/png','image/jpeg','image/webp')),
 byte_length integer not null check(byte_length between 16 and 8388608),
 url_prefix text not null check(length(url_prefix)<=1024 and url_prefix ~ '^https://[^/?#@]+(/mobile-candidate/app-api)?/api/ai/designer-reference/content[?]access_token=$'),
 created_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null
);
create function guard_designer_reference_grant() returns trigger language plpgsql as $$begin
 if TG_OP='DELETE' and OLD.expires_at<=clock_timestamp() then return OLD; end if;
 if TG_OP<>'INSERT' then raise exception 'AI_DESIGNER_REFERENCE_IMMUTABLE'; end if;
 NEW.created_at:=clock_timestamp();
 if NEW.expires_at<=NEW.created_at or NEW.expires_at>NEW.created_at+interval '1 hour'
  or not exists(select 1 from ai_designer_generations d join profiles p on p.id=d.user_id
    join ai_generation_jobs j on j.id=d.id and j.user_id=d.user_id
    where d.id=NEW.generation_id and d.user_id=NEW.owner_id and p.account_status='active'
      and j.status in ('queued','processing')) then raise exception 'AI_DESIGNER_REFERENCE_UNAVAILABLE'; end if;
 return NEW;
end $$;
create trigger designer_reference_grant_guard before insert or update or delete on ai_designer_reference_grants
 for each row execute function guard_designer_reference_grant();
create index designer_reference_grants_expiry on ai_designer_reference_grants(expires_at);
alter table ai_designer_reference_grants enable row level security;
create policy designer_reference_owner on ai_designer_reference_grants using(owner_id=nullif(current_setting('app.account_id',true),'')::uuid);

-- Preserve the routed-command fence, allowing only the exact server-issued
-- reference expansion. No prompts, ownership, pricing or model fields change.
create or replace function guard_agent_routed_submission() returns trigger language plpgsql as $$
declare route ai_agent_app_tasks%rowtype; expected jsonb; actual jsonb; reference text;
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
   reference:=actual->'image'->'reference_images'->>0;
   if reference is null or not exists(select 1 from ai_designer_reference_grants g
    where g.generation_id=NEW.generation_id and g.owner_id=NEW.user_id and g.expires_at>clock_timestamp()
      and right(reference,43) ~ '^[A-Za-z0-9_-]{43}$'
      and g.token_sha256=encode(sha256(convert_to(right(reference,43),'UTF8')),'hex')
      and reference=g.url_prefix||right(reference,43)) then raise exception 'AI_AGENT_ROUTE_COMMAND_CONFLICT'; end if;
   expected:=jsonb_set(expected,'{creative,images}',jsonb_build_array(reference),true)
      ||jsonb_build_object('image',coalesce(expected->'image','{}'::jsonb)||jsonb_build_object('reference_images',jsonb_build_array(reference)));
   if actual is distinct from expected then raise exception 'AI_AGENT_ROUTE_COMMAND_CONFLICT'; end if;
  end if;
 end if;
 return NEW;
end $$;
`;
