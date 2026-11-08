import { createHash } from "node:crypto";
import type { QueryExecutor } from "../../core/database.ts";
import { productPolicyAuthorityPredicate } from "./catalog-read-repository.ts";
import { savedWorkRetentionChecksum } from "./saved-work-retention-schema.ts";
import type { PostgresMigration } from "./migrations.ts";

// Candidate only. Source snapshots live in the existing, immutable generation job;
// admission must not be enabled until dispatch, publication and erasure are reconciled.
const sql = `
create function vehicle_product_key(value text) returns uuid language sql immutable strict as $$
 with h as (select encode(sha256(convert_to('ido-try-on-garment-v1:'||value,'UTF8')),'hex') v)
 select (substr(v,1,8)||'-'||substr(v,9,4)||'-5'||substr(v,14,3)||'-a'||substr(v,18,3)||'-'||substr(v,21,12))::uuid from h
$$;
create function vehicle_product_source_authorized(owner uuid, intent jsonb, snapshot text) returns boolean language plpgsql stable as $$
declare snap jsonb; src text; source_id uuid; valid boolean:=false; read_table text; versions integer; checksum text;
begin
 if snapshot is null or octet_length(snapshot)>524288 then return false; end if;
 snap:=snapshot::jsonb; src:=intent->'item'->>'source'; source_id:=(intent->'item'->>'id')::uuid;
 if src not in('work','favorite','cart') or jsonb_typeof(snap)<>'object' or snap->>'source' is distinct from src
  or snap->>'id' is distinct from source_id::text then return false; end if;
 if src='work' then
  if to_regnamespace('saved_work') is null then read_table:='public.ai_private_results'; else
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
    and $3->>'productId' is null and $3->>'variantId' is null and $3->'asset'->>'kind'='private_result'
    and $3->'asset'->'record'->>'generationId'=j.id::text and $3->'asset'->'record'->>'userId'=j.user_id::text
    and $3->'asset'->'record'->>'sha256'=r.sha256 and $3->'asset'->'record'->>'objectKey'=r.object_key
    and $3->'asset'->'record'->>'storageIdentity'=r.storage_identity and $3->'asset'->'record'->>'contentType'=r.content_type
    and ($3->'asset'->'record'->>'byteLength')::integer=r.byte_length
    and ($3->'version'->>'expiresAt')::timestamptz=r.expires_at and ($3->'asset'->'record'->>'expiresAt')::timestamptz<=r.expires_at
    and $3->'version'->'designBrief'=s.brief_json::jsonb and $3->'version'->>'identitySha256'=s.identity_sha256
    and $3->'version'->>'taskId'=s.task_id::text and ($3->'version'->>'taskVersion')::integer=s.task_version
    and $3->'version'->>'qualityReviewId'=s.quality_review_id::text
    and coalesce(nullif(s.brief_json::jsonb->'identity_fingerprint'->>'specialist_skill_id',''),
      nullif(s.brief_json::jsonb->'category_capability'->>'specialist_skill_id',''))='category.vehicle_wrap.body_wrap'
    and coalesce(nullif(s.brief_json::jsonb->'identity_fingerprint'->>'specialist_skill_id',''),'category.vehicle_wrap.body_wrap')='category.vehicle_wrap.body_wrap'
    and coalesce(nullif(s.brief_json::jsonb->'category_capability'->>'specialist_skill_id',''),'category.vehicle_wrap.body_wrap')='category.vehicle_wrap.body_wrap'
    and coalesce(s.brief_json::jsonb->'category_capability'->>'family','vehicle_wrap')='vehicle_wrap'
    and coalesce(s.brief_json::jsonb->'category_capability'->>'subcategory','body_wrap')='body_wrap'
    and s.brief_json::jsonb->'catalog_attributes'->>'try_on_slot' is null and s.brief_json::jsonb->>'try_on_slot' is null
    and try_on_slot_for(null,array[s.brief_json::jsonb->>'product_type']) is null
    and try_on_slot_for(null,array[s.brief_json::jsonb->'identity_fingerprint'->>'product_form']) is null
    and ($3->>'productKey')::uuid=vehicle_product_key('work:'||j.id::text||':'||r.sha256))$q$,read_table)
   into valid using source_id,owner,snap;
 else
  select exists(select 1 from products product join stores store on store.id=product.store_id
   left join product_variants variant on variant.id=nullif(snap->>'variantId','')::uuid and variant.product_id=product.id
   where product.id=(snap->>'productId')::uuid and product.status='active' and product.resource_type='product'
    and product.brand_rights_current and product.ip_rights_current and store.status='active' and store.qualification_expires_at>clock_timestamp()
    ${productPolicyAuthorityPredicate}
    and product.updated_at=(snap->'version'->>'productUpdatedAt')::timestamptz and product.price_version::text=snap->'version'->>'priceVersion'
    and snap->>'title'=product.name and snap->'version'->'attributes'=coalesce(product.catalog_attributes,'{}'::jsonb)
    and snap->'version'->'variantAttributes'=coalesce(variant.attributes,'{}'::jsonb)
    and lower(trim(product.catalog_attributes->>'product_type')) in('车身改色膜','汽车改色膜','body_wrap')
    and product.catalog_attributes->>'try_on_slot' is null and product.metadata->>'try_on_slot' is null
    and variant.attributes->>'try_on_slot' is null and try_on_slot_for(null,array[product.category]) is null
    and (not (coalesce(variant.attributes,'{}'::jsonb) ? 'product_type') or lower(trim(variant.attributes->>'product_type')) in('车身改色膜','汽车改色膜','body_wrap'))
    and snap->'asset'->>'kind'='catalog' and snap->'asset'->>'url'=(case when variant.id is not null then variant.image_url else product.cover_url end)
    and (case when snap->>'variantId' is null then src='favorite' or not exists(select 1 from product_variants where product_id=product.id)
      else variant.id is not null and variant.updated_at=(snap->'version'->>'variantUpdatedAt')::timestamptz
       and variant.price_version::text=snap->'version'->>'variantPriceVersion' end)
    and (case when src='favorite' then snap->>'variantId' is null and product.id=source_id and exists(select 1 from product_favorites f
      where f.product_id=product.id and f.user_id=owner and f.created_at=(snap->'version'->>'relationCreatedAt')::timestamptz)
     else exists(select 1 from cart_items c where c.id=source_id and c.user_id=owner and c.product_id=product.id
      and c.variant_id is not distinct from variant.id and c.created_at=(snap->'version'->>'relationCreatedAt')::timestamptz
      and c.updated_at=(snap->'version'->>'relationUpdatedAt')::timestamptz and c.customization=snap->'version'->'customization') end)
    and (snap->>'productKey')::uuid=vehicle_product_key('catalog:'||product.id::text||':'||coalesce(variant.id::text,'base')||':'||(snap->'asset'->>'url'))) into valid;
 end if;
 return coalesce(valid,false) and exists(select 1 from profiles where id=owner and account_status='active');
end $$;
create function check_vehicle_product_admission() returns trigger language plpgsql as $$
declare job ai_generation_jobs%rowtype; intent jsonb;
begin
 select * into job from ai_generation_jobs where id=NEW.generation_id; intent:=job.input->'display_agent';
 if intent->>'mode' is distinct from 'vehicle_product_v1' then return null; end if;
 if NEW.agent<>'display' or jsonb_typeof(job.input->'vehicle_product_source')<>'string'
  or not vehicle_product_source_authorized(NEW.user_id,intent,job.input->>'vehicle_product_source')
 then raise exception 'AI_VEHICLE_SOURCE_AUTHORITY_INVALID'; end if;
 return null;
end $$;
create constraint trigger vehicle_product_admission_complete after insert on ai_agent_app_tasks
 deferrable initially deferred for each row execute function check_vehicle_product_admission();
`;
export const vehicleProductAdmissionCandidate: PostgresMigration = Object.freeze({
  id: "0144_vehicle_product_admission_candidate", checksum: createHash("sha256").update(sql).digest("hex"),
  async up(tx: QueryExecutor) { await tx.query(sql); },
});
