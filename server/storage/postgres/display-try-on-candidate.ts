import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import type { PostgresMigration } from "./migrations.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { tryOnSourceGrantSql } from "./try-on-source-grant-sql.ts";

// Adds an explicitly separate source authority; the existing confirmed-design guard stays installed.
const sql = `
create function try_on_slot_for(explicit_slot text,clues text[]) returns text language plpgsql immutable as $$
declare clue text; normalized text; slot text; selected text:=null;
begin
 if explicit_slot is not null then
  if explicit_slot not in('top','bottom','outerwear','one_piece') then return null; end if;
  selected:=explicit_slot;
 end if;
 foreach clue in array clues loop
  if clue is null then continue; end if;
  if clue ~* '套装|[+＋]|\\y(outfit|set|suit)\\y' then return null; end if;
  normalized:=regexp_replace(lower(trim(clue)),'[ _-]','','g');
  normalized:=regexp_replace(normalized,'^(oversized|oversize|relaxed|loose|slim|fitted|cropped|longsleeve|shortsleeve|cotton|linen|mens|womens|宽松|修身|长袖|短袖|纯棉|棉质|亚麻|男款|女款|男士|女士)+','');
  slot:=case when normalized in('top','tshirt','shirt','blouse','sweater','hoodie','sweatshirt','上衣','衬衫','t恤','卫衣','毛衣','内搭') then 'top'
   when normalized in('bottom','pants','trousers','jeans','shorts','skirt','裤子','长裤','牛仔裤','短裤','半身裙') then 'bottom'
   when normalized in('outerwear','jacket','coat','blazer','外套','夹克','大衣','风衣','硬壳外套') then 'outerwear'
   when normalized in('onepiece','dress','jumpsuit','连衣裙','连体衣','连体裤') then 'one_piece' else null end;
  if slot is not null then if selected is not null and selected<>slot then return null; end if; selected:=slot; end if;
 end loop;
 return selected;
end $$;
create table ai_try_on_items (
 generation_id uuid not null references ai_agent_app_tasks(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 position integer not null check(position between 0 and 2),
 source text not null check(source in ('work','favorite','cart')),source_id uuid not null,
 slot text not null check(slot in ('top','bottom','outerwear','one_piece')),garment_key uuid not null,
 snapshot_json text not null check(octet_length(snapshot_json)<=524288),
 primary key(generation_id,position),unique(generation_id,source,source_id),unique(generation_id,slot),unique(generation_id,garment_key),
 check((snapshot_json::jsonb->>'source'=source and snapshot_json::jsonb->>'id'=source_id::text
   and snapshot_json::jsonb->>'slot'=slot and snapshot_json::jsonb->>'garmentKey'=garment_key::text) is true)
);
create function try_on_item_authorized(item ai_try_on_items) returns boolean language plpgsql stable as $$
declare snap jsonb:=item.snapshot_json::jsonb; valid boolean;
begin
 if item.source='work' then
  select exists(select 1 from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
   join ai_confirmed_design_sources s on s.generation_id=j.id and s.user_id=j.user_id
   join ai_private_results r on r.generation_id=j.id and r.user_id=j.user_id
   where j.id=item.source_id and j.user_id=item.user_id and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
    and r.sha256=s.asset_sha256 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    and snap->'asset'->>'kind'='private_result' and snap->'asset'->'record'->>'sha256'=r.sha256
    and snap->'asset'->'record'->>'objectKey'=r.object_key and snap->'asset'->'record'->>'storageIdentity'=r.storage_identity
    and snap->'asset'->'record'->>'contentType'=r.content_type and (snap->'asset'->'record'->>'byteLength')::integer=r.byte_length
    and (snap->'version'->>'expiresAt')::timestamptz=r.expires_at and (snap->'asset'->'record'->>'expiresAt')::timestamptz<=r.expires_at
    and snap->'designBrief'=s.brief_json::jsonb
    and snap->'version'->>'identitySha256'=s.identity_sha256 and snap->'version'->>'qualityReviewId'=s.quality_review_id::text
    and item.slot=try_on_slot_for(coalesce(s.brief_json::jsonb->'catalog_attributes'->>'try_on_slot',s.brief_json::jsonb->>'try_on_slot'),
      array[s.brief_json::jsonb->>'product_type',s.brief_json::jsonb->'identity_fingerprint'->>'product_form'])) into valid;
 else
  select exists(select 1 from products product join stores store on store.id=product.store_id
   left join product_variants variant on variant.id=nullif(snap->>'variantId','')::uuid and variant.product_id=product.id
   where product.id=(snap->>'productId')::uuid and product.status='active' and product.resource_type='product'
    and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
    ${productPolicyAuthorityPredicate}
    and product.updated_at=(snap->'version'->>'productUpdatedAt')::timestamptz and product.price_version::text=snap->'version'->>'priceVersion'
    and item.slot=try_on_slot_for(coalesce(variant.attributes->>'try_on_slot',product.catalog_attributes->>'try_on_slot',product.metadata->>'try_on_slot'),array[product.catalog_attributes->>'product_type',product.category])
    and snap->'asset'->>'kind'='catalog' and snap->'asset'->>'url'=(case when variant.id is not null then variant.image_url else product.cover_url end)
    and (case when snap->>'variantId' is null then item.source='favorite' or not exists(select 1 from product_variants where product_id=product.id)
      else variant.id is not null and variant.updated_at=(snap->'version'->>'variantUpdatedAt')::timestamptz
       and variant.price_version::text=snap->'version'->>'variantPriceVersion' end)
    and (case when item.source='favorite' then snap->>'variantId' is null and product.id=item.source_id and exists(select 1 from product_favorites f
      where f.product_id=product.id and f.user_id=item.user_id and f.created_at=(snap->'version'->>'relationCreatedAt')::timestamptz)
     else exists(select 1 from cart_items c where c.id=item.source_id and c.user_id=item.user_id and c.product_id=product.id
      and c.variant_id is not distinct from variant.id and c.updated_at=(snap->'version'->>'relationUpdatedAt')::timestamptz
      and c.customization=snap->'version'->'customization') end)) into valid;
 end if;
 return coalesce(valid,false) and exists(select 1 from profiles where id=item.user_id and account_status='active');
end $$;
create function guard_try_on_item() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_TRY_ON_SNAPSHOT_IMMUTABLE'; end if;
 if not exists(select 1 from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id
  where a.generation_id=NEW.generation_id and a.user_id=NEW.user_id and a.agent='display' and j.status='queued' and j.attempt_count=0 and not j.provider_invoked
   and j.input->'display_agent'->>'mode'='try_on'
   and j.input->'display_agent'->'items'->NEW.position=jsonb_build_object('source',NEW.source,'id',NEW.source_id::text,'slot',NEW.slot))
  then raise exception 'AI_TRY_ON_ADMISSION_AUTHORITY_INVALID'; end if;
 if not try_on_item_authorized(NEW) then raise exception 'AI_TRY_ON_SOURCE_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger try_on_item_guard before insert or update or delete on ai_try_on_items for each row execute function guard_try_on_item();
create function check_try_on_admission() returns trigger language plpgsql as $$
declare intent jsonb; amount integer;
begin
 select input->'display_agent' into intent from ai_generation_jobs where id=NEW.generation_id;
 if intent->>'mode' is distinct from 'try_on' then return null; end if;
 select count(*) into amount from ai_try_on_items where generation_id=NEW.generation_id and user_id=NEW.user_id;
 if NEW.agent<>'display' or amount not between 1 and 3 or amount<>jsonb_array_length(intent->'items')
  or exists(select 1 from ai_try_on_items where generation_id=NEW.generation_id and slot='one_piece')
    and exists(select 1 from ai_try_on_items where generation_id=NEW.generation_id and slot in('top','bottom'))
 then raise exception 'AI_TRY_ON_ADMISSION_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger try_on_admission_complete after insert on ai_agent_app_tasks deferrable initially deferred for each row execute function check_try_on_admission();
alter table ai_display_agent_submissions alter column confirmation_id drop not null;
do $$ declare binding text; count_found integer; begin
 select count(*),min(conname) into count_found,binding from pg_constraint where conrelid='ai_display_agent_submissions'::regclass and contype='c'
  and position('confirmation_id' in pg_get_constraintdef(oid))>0 and position('request_body' in pg_get_constraintdef(oid))>0;
 if count_found<>1 then raise exception 'AI_TRY_ON_PRIOR_CONSTRAINT_REQUIRED'; end if;
 execute format('alter table ai_display_agent_submissions drop constraint %I',binding);
end $$;
alter table ai_display_agent_submissions add constraint display_source_kind_binding check((
 jsonb_typeof(request_body::jsonb)='object' and request_body::jsonb->>'user_id'=user_id::text and request_body::jsonb->>'project_id'=project_id::text
 and intent_json::jsonb->>'projectId'=project_id::text
 and (case when confirmation_id is not null then intent_json::jsonb->'selection'->>'confirmationId'=confirmation_id::text and not (intent_json::jsonb ? 'mode')
  else intent_json::jsonb->>'mode'='try_on' and request_body::jsonb ? 'try_on' and not(request_body::jsonb ? 'design_asset') and not(request_body::jsonb ? 'design_brief') end)) is true);
-- Keep the original function and every original check for legacy rows. Only the new null-confirmation branch uses the new guard.
drop trigger display_agent_submission_guard on ai_display_agent_submissions;
create trigger display_agent_submission_legacy_guard before insert or update on ai_display_agent_submissions for each row when(NEW.confirmation_id is not null) execute function guard_display_agent_submission();
create trigger display_agent_submission_delete_guard before delete on ai_display_agent_submissions for each row execute function guard_display_agent_submission();
create function guard_try_on_submission() returns trigger language plpgsql as $$
declare body jsonb:=NEW.request_body::jsonb; amount integer;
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
 select count(*) into amount from ai_try_on_items where generation_id=NEW.generation_id and user_id=NEW.user_id;
 if amount not between 1 and 3 or jsonb_array_length(body->'try_on'->'garments') is distinct from amount
  or (body->'options'->>'auto_select_outputs'='false' and body->'options'->>'generate_model_display'='true'
   and body->'options'->>'generate_scene'='false' and body->'options'->>'generate_poster'='false' and body->'options'->>'max_auto_refine'='1'
   and body->'options'->>'scene_description'=NEW.intent_json::jsonb->>'scene'
   and body->'try_on'->'person'->>'content_sha256' ~ '^[a-f0-9]{64}$') is not true
  or exists(select 1 from ai_try_on_items i where i.generation_id=NEW.generation_id and (not try_on_item_authorized(i)
   or (body->'try_on'->'garments'->i.position->>'item_id'=i.garment_key::text and body->'try_on'->'garments'->i.position->>'slot'=i.slot
    and body->'try_on'->'garments'->i.position->>'content_sha256' ~ '^[a-f0-9]{64}$'
    and (case when i.source='work' then body->'try_on'->'garments'->i.position->>'content_sha256'=i.snapshot_json::jsonb->'asset'->'record'->>'sha256'
      and body->'try_on'->'garments'->i.position->'design_brief'=i.snapshot_json::jsonb->'designBrief'
     else not(body->'try_on'->'garments'->i.position ? 'design_brief') end)) is not true))
  or not exists(select 1 from ai_generation_jobs j join profiles p on p.id=j.user_id
   join ai_credit_reservations cr on cr.generation_id=j.id and cr.user_id=j.user_id and cr.attempt_count=j.attempt_count
   join ai_generation_cost_events cost on cost.generation_id=j.id and cost.user_id=j.user_id and cost.attempt_count=j.attempt_count
   where j.id=NEW.generation_id and j.user_id=NEW.user_id and j.project_id=NEW.project_id and j.kind='scene' and j.status='processing'
    and j.lease_until>clock_timestamp() and p.account_status='active' and (NEW.state='prepared' or j.attempt_count=NEW.dispatch_attempt and j.lease_owner=NEW.dispatch_worker)
    and j.input->'display_agent'=NEW.intent_json::jsonb and cr.status='reserved' and cr.credits=j.estimated_credits
    and cr.price_version=j.billing_price_version and cost.status='started' and NEW.design_reference_expires_at>clock_timestamp()
    and not exists(select 1 from ai_agent_submissions creative where creative.generation_id=j.id))
 then raise exception 'AI_TRY_ON_DISPATCH_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger display_agent_submission_try_on_guard before insert or update on ai_display_agent_submissions for each row when(NEW.confirmation_id is null) execute function guard_try_on_submission();
-- Extend only the selected-output expression. All established result/credit/private-storage checks remain byte-for-byte.
do $$ declare definition text; prior text:=$needle$s.intent_json::jsonb->'selection'->'outputs'$needle$; begin
 definition:=pg_get_functiondef('guard_display_publication()'::regprocedure);
 if length(definition)-length(replace(definition,prior,''))<>length(prior) then raise exception 'AI_TRY_ON_PRIOR_PUBLICATION_GUARD_REQUIRED'; end if;
 execute replace(definition,prior,$replacement$(case when s.intent_json::jsonb->>'mode'='try_on' then '["model_display"]'::jsonb else s.intent_json::jsonb->'selection'->'outputs' end)$replacement$);
end $$;
${tryOnSourceGrantSql}
`;
export const displayTryOnCandidateMigration: PostgresMigration = Object.freeze({ id: "0119_display_try_on_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); } });
