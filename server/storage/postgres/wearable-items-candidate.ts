import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { savedWorkRetentionChecksum } from "./saved-work-retention-schema.ts";
import type { PostgresMigration } from "./migrations.ts";

// Independent candidate: never registered in the live runtime until dispatch and publication
// authorities have also been implemented and validated.
const sql = `
create table ai_wearable_items (
 generation_id uuid not null references ai_agent_app_tasks(generation_id) on delete restrict,
 user_id uuid not null references profiles(id) on delete restrict,
 position integer not null check(position between 0 and 5),
 source text not null check(source in ('work','favorite','cart')), source_id uuid not null,
 slot text not null check(slot in ('top','bottom','outerwear','one_piece','outerwear_bottom','hand','ear','neck')),
 garment_key uuid not null, snapshot_json text not null check(octet_length(snapshot_json)<=524288),
 primary key(generation_id,position), unique(generation_id,source,source_id),
 unique(generation_id,slot), unique(generation_id,garment_key),
 check((snapshot_json::jsonb->>'source'=source and snapshot_json::jsonb->>'id'=source_id::text
  and snapshot_json::jsonb->>'slot'=slot and snapshot_json::jsonb->>'garmentKey'=garment_key::text) is true)
);
create function wearable_item_authorized(item ai_wearable_items) returns boolean language plpgsql stable as $$
declare snap jsonb:=item.snapshot_json::jsonb; valid boolean; read_table text; versions integer; checksum text;
begin
 if item.source='work' then
  if to_regnamespace('saved_work') is null then read_table:='public.ai_private_results';
  else
   execute 'select count(*),min(checksum) from saved_work.schema_version where version=1' into versions,checksum;
   if versions<>1 or checksum<>'${savedWorkRetentionChecksum}' then return false; end if;
   read_table:='saved_work.private_results';
  end if;
  execute format($q$select exists(select 1 from ai_generation_jobs j join ai_agent_app_tasks a on a.generation_id=j.id and a.agent='creative'
   join ai_confirmed_design_sources s on s.generation_id=j.id and s.user_id=j.user_id
   join %s r on r.generation_id=j.id and r.user_id=j.user_id
   where j.id=$1 and j.user_id=$2 and j.status='completed' and r.state='active' and r.expires_at>clock_timestamp()
    and exists(select 1 from ai_design_confirmations c where c.generation_id=j.id and c.user_id=j.user_id)
    and r.sha256=s.asset_sha256 and j.storage_path=r.object_key and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
    and $3->'asset'->>'kind'='private_result' and $3->'asset'->'record'->>'sha256'=r.sha256
    and $3->'asset'->'record'->>'objectKey'=r.object_key and $3->'asset'->'record'->>'storageIdentity'=r.storage_identity
    and $3->'asset'->'record'->>'contentType'=r.content_type and ($3->'asset'->'record'->>'byteLength')::integer=r.byte_length
    and ($3->'version'->>'expiresAt')::timestamptz=r.expires_at and ($3->'asset'->'record'->>'expiresAt')::timestamptz<=r.expires_at
    and $3->'designBrief'=s.brief_json::jsonb and $3->'version'->>'identitySha256'=s.identity_sha256
    and $3->'version'->>'taskId'=s.task_id::text and ($3->'version'->>'taskVersion')::integer=s.task_version
    and $3->'version'->>'qualityReviewId'=s.quality_review_id::text and $4=wearable_work_slot(s.brief_json::jsonb))$q$,read_table)
   into valid using item.source_id,item.user_id,snap,item.slot;
 else
  select exists(select 1 from products product join stores store on store.id=product.store_id
   left join product_variants variant on variant.id=nullif(snap->>'variantId','')::uuid and variant.product_id=product.id
   where product.id=(snap->>'productId')::uuid and product.status='active' and product.resource_type='product'
    and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
    ${productPolicyAuthorityPredicate}
    and product.updated_at=(snap->'version'->>'productUpdatedAt')::timestamptz and product.price_version::text=snap->'version'->>'priceVersion'
    and snap->'version'->'attributes'=coalesce(product.catalog_attributes,'{}'::jsonb)
    and snap->'version'->'variantAttributes'=coalesce(variant.attributes,'{}'::jsonb)
    and item.slot=wearable_catalog_slot(coalesce(product.catalog_attributes,'{}'::jsonb),coalesce(variant.attributes,'{}'::jsonb),
      coalesce(product.metadata,'{}'::jsonb),product.category)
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
create function guard_wearable_item() returns trigger language plpgsql as $$
begin
 if TG_OP<>'INSERT' then raise exception 'AI_WEARABLE_SNAPSHOT_IMMUTABLE'; end if;
 if not exists(select 1 from ai_agent_app_tasks a join ai_generation_jobs j on j.id=a.generation_id
  where a.generation_id=NEW.generation_id and a.user_id=NEW.user_id and a.agent='display' and j.status='queued'
   and j.attempt_count=0 and not j.provider_invoked and j.input->'display_agent'->>'mode'='wearable_v1'
   and j.input->'display_agent'->'items'->NEW.position=jsonb_build_object('source',NEW.source,'id',NEW.source_id::text,'slot',NEW.slot))
  then raise exception 'AI_WEARABLE_ADMISSION_AUTHORITY_INVALID'; end if;
 if not wearable_item_authorized(NEW) then raise exception 'AI_WEARABLE_SOURCE_AUTHORITY_INVALID'; end if;
 return NEW;
end $$;
create trigger wearable_item_guard before insert or update or delete on ai_wearable_items for each row execute function guard_wearable_item();
create function check_wearable_admission() returns trigger language plpgsql as $$
declare intent jsonb; amount integer;
begin
 select input->'display_agent' into intent from ai_generation_jobs where id=NEW.generation_id;
 if intent->>'mode' is distinct from 'wearable_v1' then return null; end if;
 select count(*) into amount from ai_wearable_items where generation_id=NEW.generation_id and user_id=NEW.user_id;
 if NEW.agent<>'display' or amount not between 1 and 6 or amount<>jsonb_array_length(intent->'items')
  or exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot='one_piece')
   and exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot in('top','bottom','outerwear_bottom'))
  or exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot='outerwear_bottom')
   and exists(select 1 from ai_wearable_items where generation_id=NEW.generation_id and slot in('outerwear','bottom'))
 then raise exception 'AI_WEARABLE_ADMISSION_INCOMPLETE'; end if;
 return null;
end $$;
create constraint trigger wearable_admission_complete after insert on ai_agent_app_tasks
 deferrable initially deferred for each row execute function check_wearable_admission();
`;
export const wearableItemsCandidate: PostgresMigration = Object.freeze({
  id: "0141_wearable_items_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
