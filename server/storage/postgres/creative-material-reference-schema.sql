-- Additive extension; does not modify the original designer migration checksum.
begin;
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

commit;
