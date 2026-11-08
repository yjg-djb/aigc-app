import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Independent candidate after 0147; never activated automatically. Object deletion remains separate.
const sql = `
grant select,update(input,prompt) on ai_generation_jobs to ido_display_source_eraser_v1;
grant select,update(intent_json,request_body,request_fingerprint) on ai_display_agent_submissions to ido_display_source_eraser_v1;
grant select on ai_agent_app_tasks to ido_display_source_eraser_v1;
grant select,delete on ai_agent_app_drafts to ido_display_source_eraser_v1;

create function public.display_erasure_intent(project uuid, mode text) returns jsonb language sql immutable strict as $$
 select jsonb_build_object('mode',mode,'projectId',project::text)
$$;
create function public.display_erasure_request(owner uuid, project uuid, mode text) returns jsonb language sql immutable strict as $$
 select jsonb_build_object('user_id',owner::text,'project_id',project::text) ||
  case mode when 'wearable_v1' then jsonb_build_object('wearable','{}'::jsonb)
   when 'vehicle_product_v1' then jsonb_build_object('vehicle_catalog_film','{}'::jsonb,'vehicle_transfer','{}'::jsonb)
   else '{}'::jsonb end
$$;
create function public.display_erasure_owner_authorized(owner uuid) returns boolean language sql stable as $$
 select current_user='ido_display_source_eraser_v1' and exists(select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=owner and p.account_status='deletion_executing' and r.status='executing')
$$;
create function public.display_erasure_job_update(oldrow public.ai_generation_jobs,newrow public.ai_generation_jobs) returns boolean language sql stable as $$
 select public.display_erasure_owner_authorized(oldrow.user_id)
  and oldrow.status in ('completed','failed','cancelled') and oldrow.input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (to_jsonb(newrow)-'input'-'prompt')=(to_jsonb(oldrow)-'input'-'prompt')
  and newrow.prompt='[erased]' and newrow.input=jsonb_build_object('display_agent',public.display_erasure_intent(oldrow.project_id,oldrow.input->'display_agent'->>'mode'))
$$;
create function public.display_erasure_submission_update(oldrow public.ai_display_agent_submissions,newrow public.ai_display_agent_submissions) returns boolean language sql stable as $$
 select public.display_erasure_owner_authorized(oldrow.user_id)
  and oldrow.intent_json::jsonb->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (to_jsonb(newrow)-'intent_json'-'request_body'-'request_fingerprint')=(to_jsonb(oldrow)-'intent_json'-'request_body'-'request_fingerprint')
  and newrow.intent_json=public.display_erasure_intent(oldrow.project_id,oldrow.intent_json::jsonb->>'mode')::text
  and newrow.request_body=public.display_erasure_request(oldrow.user_id,oldrow.project_id,oldrow.intent_json::jsonb->>'mode')::text
  and newrow.request_fingerprint=encode(sha256(convert_to(newrow.request_body,'UTF8')),'hex')
$$;
do $$ declare name text; definition text; anchor text:=E'\\nbegin\\n'; extra text; begin
 foreach name in array array['guard_agent_routed_generation','guard_display_generation_terminal','guard_display_review_completion'] loop
  definition:=pg_get_functiondef(format('public.%I()',name)::regprocedure);
  if length(definition)-length(replace(definition,anchor,''))<>length(anchor) then raise exception 'DISPLAY_ERASER_JOB_GUARD_CHANGED'; end if;
  extra:=anchor||E' if TG_OP=''UPDATE'' and public.display_erasure_job_update(OLD,NEW) then return NEW; end if;\\n';
  execute replace(definition,anchor,extra);
 end loop;
 foreach name in array array['guard_display_agent_submission','guard_wearable_submission','guard_vehicle_product_submission'] loop
  definition:=pg_get_functiondef(format('public.%I()',name)::regprocedure);
  if length(definition)-length(replace(definition,anchor,''))<>length(anchor) then raise exception 'DISPLAY_ERASER_SUBMISSION_GUARD_CHANGED'; end if;
  extra:=anchor||E' if TG_OP=''UPDATE'' and public.display_erasure_submission_update(OLD,NEW) then return NEW; end if;\\n';
  execute replace(definition,anchor,extra);
 end loop;
 definition:=pg_get_functiondef('public.guard_agent_app_dispatch_deadline()'::regprocedure);
 if length(definition)-length(replace(definition,anchor,''))<>length(anchor) then raise exception 'DISPLAY_ERASER_DEADLINE_GUARD_CHANGED'; end if;
 extra:=anchor||E' if TG_TABLE_NAME=''ai_display_agent_submissions'' then\\n  if TG_OP=''UPDATE'' and public.display_erasure_submission_update(OLD,NEW) then return NEW; end if;\\n end if;\\n';
 execute replace(definition,anchor,extra);
end $$;

create function public.erase_display_payloads_v1(request uuid, owner uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare jobs integer; submissions integer; drafts integer; previous_account text:=current_setting('app.account_id',true);
begin
 if request is null or owner is null then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 perform set_config('app.account_id',owner::text,true);
 if not exists(select 1 from public.profiles p join public.account_deletion_requests r on r.user_id=p.id
  where p.id=owner and r.id=request and p.account_status='deletion_executing' and r.status='executing' for update of p,r)
  then raise exception 'DISPLAY_ERASER_REQUEST_INVALID'; end if;
 if exists(select 1 from public.ai_generation_jobs j where j.user_id=owner and j.input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
  and j.status not in ('completed','failed','cancelled')) then raise exception 'DISPLAY_ERASER_TASKS_PENDING'; end if;
 delete from public.ai_agent_app_drafts d where d.user_id=owner and d.command_json::jsonb->'body'->'input'->>'mode' in ('wearable_v1','vehicle_product_v1');
 get diagnostics drafts=row_count;
 update public.ai_display_agent_submissions s set
  request_body=public.display_erasure_request(s.user_id,s.project_id,s.intent_json::jsonb->>'mode')::text,
  request_fingerprint=encode(sha256(convert_to(public.display_erasure_request(s.user_id,s.project_id,s.intent_json::jsonb->>'mode')::text,'UTF8')),'hex'),
  intent_json=public.display_erasure_intent(s.project_id,s.intent_json::jsonb->>'mode')::text
 where s.user_id=owner and s.intent_json::jsonb->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (s.intent_json<>public.display_erasure_intent(s.project_id,s.intent_json::jsonb->>'mode')::text
   or s.request_body<>public.display_erasure_request(s.user_id,s.project_id,s.intent_json::jsonb->>'mode')::text); get diagnostics submissions=row_count;
 update public.ai_generation_jobs j set prompt='[erased]',
  input=jsonb_build_object('display_agent',public.display_erasure_intent(j.project_id,j.input->'display_agent'->>'mode'))
 where j.user_id=owner and j.input->'display_agent'->>'mode' in ('wearable_v1','vehicle_product_v1')
  and (j.prompt<>'[erased]' or j.input<>jsonb_build_object('display_agent',public.display_erasure_intent(j.project_id,j.input->'display_agent'->>'mode'))); get diagnostics jobs=row_count;
 perform set_config('app.account_id',coalesce(previous_account,''),true);
 return jsonb_build_object('jobs',jobs,'submissions',submissions,'drafts',drafts);
end $$;
revoke all on function public.erase_display_payloads_v1(uuid,uuid) from public;
grant create on schema public to ido_display_source_eraser_v1;
alter function public.erase_display_payloads_v1(uuid,uuid) owner to ido_display_source_eraser_v1;
revoke create on schema public from ido_display_source_eraser_v1;
`;
export const displayPayloadErasureCandidate: PostgresMigration = Object.freeze({
  id: "0148_display_payload_erasure_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});

export const displayPayloadErasureFunctions = Object.freeze([...sql.matchAll(/create function public\.(\w+)\([\s\S]*? as \$\$([\s\S]*?)\$\$;/gu)]
  .map(match => Object.freeze({ name: match[1]!, digest: createHash("sha256").update(match[2]!).digest("hex") })));
