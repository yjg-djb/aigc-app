import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Candidate only. Existing versions retain their original source and transition guards.
const sql = `
alter table ai_display_agent_submissions drop constraint display_source_kind_binding;
alter table ai_display_agent_submissions add constraint display_source_kind_binding check((
 jsonb_typeof(request_body::jsonb)='object' and request_body::jsonb->>'user_id'=user_id::text and request_body::jsonb->>'project_id'=project_id::text
 and intent_json::jsonb->>'projectId'=project_id::text
 and (case when confirmation_id is not null then intent_json::jsonb->'selection'->>'confirmationId'=confirmation_id::text and not (intent_json::jsonb ? 'mode')
  else (intent_json::jsonb->>'mode'='try_on' and request_body::jsonb ? 'try_on' or
        intent_json::jsonb->>'mode'='wearable_v1' and request_body::jsonb ? 'wearable')
    and not(request_body::jsonb ? 'design_asset') and not(request_body::jsonb ? 'design_brief') end)) is true);
drop trigger display_agent_submission_try_on_guard on ai_display_agent_submissions;
create trigger display_agent_submission_try_on_guard before insert or update on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='try_on') execute function guard_try_on_submission();
drop trigger display_agent_submission_v2_guard on ai_display_agent_submissions;
create trigger display_agent_submission_v2_guard before insert on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='try_on') execute function guard_try_on_v2_submission();
create function guard_wearable_submission() returns trigger language plpgsql as $$
declare body jsonb:=NEW.request_body::jsonb; intent jsonb:=NEW.intent_json::jsonb; req jsonb:=body->'wearable'; amount integer;
begin
 if TG_OP='UPDATE' then
  if row(NEW.generation_id,NEW.user_id,NEW.project_id,NEW.confirmation_id,NEW.scope_hash,NEW.idempotency_key,NEW.intent_json,NEW.request_body,NEW.request_fingerprint,NEW.design_reference_expires_at)
   is distinct from row(OLD.generation_id,OLD.user_id,OLD.project_id,OLD.confirmation_id,OLD.scope_hash,OLD.idempotency_key,OLD.intent_json,OLD.request_body,OLD.request_fingerprint,OLD.design_reference_expires_at)
   then raise exception 'AI_DISPLAY_SUBMISSION_IMMUTABLE'; end if;
  if OLD.state='prepared' then
   if NEW.state<>'dispatching' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
  else
   if row(NEW.dispatch_token,NEW.dispatch_attempt,NEW.dispatch_worker) is distinct from row(OLD.dispatch_token,OLD.dispatch_attempt,OLD.dispatch_worker)
    or not((OLD.state='dispatching' and NEW.state in('outcome_unknown','bound')) or (OLD.state='outcome_unknown' and NEW.state='bound')) then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
   return NEW;
  end if;
 elsif NEW.state<>'prepared' then raise exception 'AI_DISPLAY_TRANSITION_INVALID'; end if;
 select count(*) into amount from ai_wearable_items where generation_id=NEW.generation_id and user_id=NEW.user_id;
 if amount not between 1 and 6 or jsonb_array_length(req->'items') is distinct from amount
  or (intent->>'mode'='wearable_v1' and req->>'contract_version'='wearable_display_v1' and req->>'scene'=intent->>'scene'
    and req->>'view'=intent->>'view' and req->'person'->>'content_sha256' ~ '^[a-f0-9]{64}$'
    and (case when intent->>'overallGenerationId' is null then not(req ? 'overall_anchor')
      else req->'overall_anchor'->>'content_sha256' ~ '^[a-f0-9]{64}$' end)) is not true
  or exists(select 1 from ai_wearable_items i where i.generation_id=NEW.generation_id and (not wearable_item_authorized(i)
    or (req->'items'->i.position->>'item_id'=i.garment_key::text and req->'items'->i.position->>'slot'=i.slot
      and req->'items'->i.position->'image'->>'content_sha256' ~ '^[a-f0-9]{64}$'
      and (case when i.source='work' then req->'items'->i.position->'image'->>'content_sha256'=i.snapshot_json::jsonb->'asset'->'record'->>'sha256'
        and req->'items'->i.position->'design_brief'=i.snapshot_json::jsonb->'designBrief'
       else not(req->'items'->i.position ? 'design_brief') end)) is not true))
  or (intent->>'overallGenerationId' is not null and not exists(
   select 1 from ai_generation_jobs parent join ai_private_results r on r.generation_id=parent.id and r.user_id=parent.user_id
    join ai_display_publications p on p.generation_id=parent.id and p.user_id=parent.user_id and p.state='published'
    join ai_display_agent_submissions parent_submission on parent_submission.generation_id=parent.id
      and parent_submission.user_id=parent.user_id and parent_submission.state='bound'
    where parent.id=(intent->>'overallGenerationId')::uuid and parent.user_id=NEW.user_id and parent.status='completed'
     and r.state='active' and r.expires_at>clock_timestamp() and parent.storage_path=r.object_key
     and parent.image_url='/api/ai/private-results/'||parent.id::text||'/content'
     and not exists(select 1 from ai_display_result_reviews review where review.generation_id=parent.id)
     and req->'overall_anchor'->>'content_sha256'=r.sha256
     and req->'person'->>'content_sha256'=parent_submission.request_body::jsonb->'wearable'->'person'->>'content_sha256'
     and parent.input->'display_agent'->>'mode'='wearable_v1' and parent.input->'display_agent'->>'view'='overall'
     and parent.input->'display_agent'->>'projectId'=intent->>'projectId' and parent.input->'display_agent'->>'modelId'=intent->>'modelId'
     and parent.input->'display_agent'->>'scene'=intent->>'scene' and parent.input->'display_agent'->'items'=intent->'items'
     and (select count(*) from ai_wearable_items i where i.generation_id=parent.id and i.user_id=NEW.user_id)=amount
     and not exists(select 1 from ai_wearable_items current_item left join ai_wearable_items parent_item
       on parent_item.generation_id=parent.id and parent_item.user_id=NEW.user_id and parent_item.position=current_item.position
       where current_item.generation_id=NEW.generation_id and (current_item.snapshot_json is distinct from parent_item.snapshot_json
        or req->'items'->current_item.position->'image'->>'content_sha256' is distinct from
          parent_submission.request_body::jsonb->'wearable'->'items'->current_item.position->'image'->>'content_sha256'))))
  or not exists(select 1 from ai_generation_jobs j join profiles owner on owner.id=j.user_id
   join ai_credit_reservations cr on cr.generation_id=j.id and cr.user_id=j.user_id and cr.attempt_count=j.attempt_count
   join ai_generation_cost_events cost on cost.generation_id=j.id and cost.user_id=j.user_id and cost.attempt_count=j.attempt_count
   where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and j.kind='scene' and j.status='processing'
    and j.lease_until>clock_timestamp() and owner.account_status='active' and (NEW.state='prepared' or j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker)
    and j.input->'display_agent'=intent and cr.status='reserved' and cr.credits=j.estimated_credits
    and cr.price_version=j.billing_price_version and cost.status='started' and NEW.design_reference_expires_at>clock_timestamp()
    and not exists(select 1 from ai_agent_submissions creative where creative.generation_id=j.id))
 then raise exception 'AI_WEARABLE_DISPATCH_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_wearable_guard before insert or update on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='wearable_v1') execute function guard_wearable_submission();
do $$ declare definition text; prior text:=$needle$(case when s.intent_json::jsonb->>'mode'='try_on' then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$needle$; begin
 definition:=pg_get_functiondef('guard_display_publication()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_WEARABLE_PRIOR_PUBLICATION_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$(case when s.intent_json::jsonb->>'mode' in ('try_on','wearable_v1') then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$replacement$);
end $$;
`;
export const wearableSubmissionCandidate: PostgresMigration = Object.freeze({
  id: "0143_wearable_submission_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
