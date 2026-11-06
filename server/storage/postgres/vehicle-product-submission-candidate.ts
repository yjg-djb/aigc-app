import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";

// Candidate only. The 0143 wearable and existing legacy guards remain installed.
const sql = `
alter table ai_display_agent_submissions drop constraint display_source_kind_binding;
alter table ai_display_agent_submissions add constraint display_source_kind_binding check((
 jsonb_typeof(request_body::jsonb)='object' and request_body::jsonb->>'user_id'=user_id::text and request_body::jsonb->>'project_id'=project_id::text
 and intent_json::jsonb->>'projectId'=project_id::text
 and (case when confirmation_id is not null then intent_json::jsonb->'selection'->>'confirmationId'=confirmation_id::text and not (intent_json::jsonb ? 'mode')
  else (intent_json::jsonb->>'mode'='try_on' and request_body::jsonb ? 'try_on' or
        intent_json::jsonb->>'mode'='wearable_v1' and request_body::jsonb ? 'wearable' or
        intent_json::jsonb->>'mode'='vehicle_product_v1' and request_body::jsonb ? 'vehicle_catalog_film' and request_body::jsonb ? 'vehicle_transfer')
    and not(request_body::jsonb ? 'design_asset') and not(request_body::jsonb ? 'design_brief') end)) is true);
create function guard_vehicle_product_submission() returns trigger language plpgsql as $$
declare body jsonb:=NEW.request_body::jsonb; intent jsonb:=NEW.intent_json::jsonb; film jsonb:=body->'vehicle_catalog_film'; vehicle jsonb:=body->'vehicle_transfer';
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
 if (intent->>'mode'='vehicle_product_v1' and film->>'contract_version'='vehicle_catalog_film_v1'
  and film->>'content_sha256' ~ '^[a-f0-9]{64}$' and vehicle->>'contract_version'='vehicle_transfer_v1'
  and vehicle->>'content_sha256'=intent->'vehicle'->>'sha256'
  and body->'options'->>'scene_description'=intent->>'scene' and body->'options'->>'generate_scene'='true'
  and body->'options'->>'auto_select_outputs'='false' and body->'options'->>'generate_model_display'='false'
  and body->'options'->>'generate_poster'='false') is not true
  or not exists(select 1 from ai_generation_jobs j join profiles owner on owner.id=j.user_id
   join ai_credit_reservations cr on cr.generation_id=j.id and cr.user_id=j.user_id and cr.attempt_count=j.attempt_count
   join ai_generation_cost_events cost on cost.generation_id=j.id and cost.user_id=j.user_id and cost.attempt_count=j.attempt_count
   where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and j.kind='scene' and j.status='processing'
    and j.lease_until>clock_timestamp() and owner.account_status='active' and (NEW.state='prepared' or j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker)
    and j.input->'display_agent'=intent and cr.status='reserved' and cr.credits=j.estimated_credits
    and cr.price_version=j.billing_price_version and cost.status='started' and NEW.design_reference_expires_at>clock_timestamp()
    and not exists(select 1 from ai_agent_submissions creative where creative.generation_id=j.id)
    and vehicle_product_source_authorized(j.user_id,intent,j.input->>'vehicle_product_source')
    and film->>'item_id'=(j.input->>'vehicle_product_source')::jsonb->>'productKey'
    and (case when intent->'item'->>'source'='work' then film->>'content_sha256'=(j.input->>'vehicle_product_source')::jsonb->'asset'->'record'->>'sha256'
      else true end))
 then raise exception 'AI_VEHICLE_DISPATCH_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_vehicle_product_guard before insert or update on ai_display_agent_submissions
 for each row when(NEW.confirmation_id is null and NEW.intent_json::jsonb->>'mode'='vehicle_product_v1') execute function guard_vehicle_product_submission();
do $$ declare definition text; prior text:=$needle$(case when s.intent_json::jsonb->>'mode' in ('try_on','wearable_v1') then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$needle$; begin
 definition:=pg_get_functiondef('guard_display_publication()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_VEHICLE_PRIOR_PUBLICATION_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$(case when s.intent_json::jsonb->>'mode'='vehicle_product_v1' then '["scene"]'::jsonb when s.intent_json::jsonb->>'mode' in ('try_on','wearable_v1') then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$replacement$);
end $$;
`;
export const vehicleProductSubmissionCandidate: PostgresMigration = Object.freeze({
  id: "0145_vehicle_product_submission_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
