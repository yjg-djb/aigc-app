import type { Database } from "../../core/database.ts";
import { productVisibilityFrom } from "./catalog-read-repository.ts";
import { presentationStoreSql } from "./presentation-store-sql.ts";

const schema="ido_public_catalog";
const marker="ido-public-catalog-v1";
const views: Record<string,string> = {
  stores:`select s.id,s.name,s.slug,s.store_type,case when exists(select from public.profiles p where p.id=s.owner_id and p.account_status='active'
      and not exists(select from public.account_preferences pref where pref.user_id=p.id and not pref.discoverable_profile)) then s.owner_id end owner_id,
    s.status,s.qualification_expires_at,s.logo_url,s.description,s.updated_at from public.stores s where s.status='active' and s.qualification_expires_at>statement_timestamp()`,
  product_categories:`select id,parent_id,name,slug,allows_products,status,sort_order,manufacturing_requirements from public.product_categories where status='active' and allows_products`,
  category_attributes:`select a.id,a.category_id,a.key,a.label,a.layer,a.value_type,a.required,a.unit,a.options,a.applies_to_descendants,a.status,a.sort_order from public.category_attributes a join ido_public_catalog.product_categories c on c.id=a.category_id where a.status='active'`,
  products:`select product.id,product.store_id,product.sku,product.name,product.category,product.category_id,product.brand_id,product.ip_license_id,
    product.catalog_attributes,product.resource_type,product.description,product.cover_url,product.gallery,product.base_price,product.currency,
    product.delivery_min_days,product.delivery_max_days,product.after_sales_summary,product.shipping_method,product.shipping_fee,
    product.price_version,product.price_updated_at,product.customizable,product.customization_schema,product.status,product.metadata,
    product.created_at,product.updated_at,product.brand_rights_current,product.ip_rights_current ${productVisibilityFrom}`,
  product_variants:`select v.id,v.product_id,v.name,v.sku,v.barcode,v.image_url,v.attributes,v.price,v.price_version,v.price_updated_at,v.stock,v.low_stock_threshold,
    v.weight_grams,v.manufacturing_spec,v.created_at,v.updated_at from public.product_variants v join ido_public_catalog.products p on p.id=v.product_id`,
  product_reviews:`select r.id,r.product_id,r.reviewer_name,r.rating,r.body,r.status,r.published_at from public.product_reviews r join ido_public_catalog.products p on p.id=r.product_id where r.status='active'`,
  product_templates:`select t.product_id,t.store_id,t.status,t.fixed_attributes,t.editable_attributes,t.manufacturing_rules from public.product_templates t join ido_public_catalog.products p
    on p.id=t.product_id and p.store_id=t.store_id and p.customizable where t.status='active'`,
  manufacturing_profiles:`select m.store_id,m.status,m.materials,m.process,m.limitations from public.manufacturing_profiles m where m.status='active'
    and exists (select from ido_public_catalog.products p where p.store_id=m.store_id and p.customizable)`,
  creation_projects:`select c.id,case when not exists(select from public.account_preferences pref where pref.user_id=c.user_id and not pref.discoverable_profile) then c.user_id end user_id,
    c.public_title,c.public_body,c.content_kind,c.cover_asset_ref,c.publication_status,c.moderation_status,c.visibility,c.published_at
    from public.creation_projects c join public.profiles p on p.id=c.user_id and p.account_status='active'
    where c.publication_status='published' and c.moderation_status='active' and c.visibility='public' and c.published_at is not null`,
  profiles:`select p.id,p.display_name,p.bio,p.avatar_url,p.updated_at,${presentationStoreSql("p",true)} is null creator_discoverable
    from public.profiles p where p.account_status='active' and exists(select from ido_public_catalog.creation_projects c where c.user_id=p.id)
    and not exists (select from public.account_preferences pref where pref.user_id=p.id and not pref.discoverable_profile)`,
  market_experience_versions:`select id,version_no,label,status,cache_version,layout,effective_from,effective_until,published_at from public.market_experience_versions
    where status='published' and effective_from<=statement_timestamp() and (effective_until is null or effective_until>statement_timestamp())`,
  market_experience_items:`select i.id,i.version_id,i.item_key,i.item_type,i.sort_order,i.store_id,i.title,i.subtitle,i.asset_url,i.payload,i.is_enabled
    from public.market_experience_items i join ido_public_catalog.market_experience_versions v on v.id=i.version_id
    where i.is_enabled and (i.item_type<>'store' or exists(select from ido_public_catalog.stores s where s.id=i.store_id))`
};

/** Closed list of read-only projections; the product rule is compiled from the actual catalogue repository. */
export async function installPublicCatalogRuntime(db:Database,name:string,role:string,remove=false) {
  if(!/^[a-z][a-z0-9_]{0,62}$/u.test(role)||!name)throw Error("INVALID_CATALOG_RUNTIME");
  await db.run(async tx=>{
    await tx.query("set local search_path=pg_catalog,public,pg_temp; set local lock_timeout='3s'");
    const target=(await tx.query<{safe:boolean;known:boolean;present:boolean}>(`select current_database()=$1 and exists(select from pg_roles r where r.rolname=$2 and r.rolcanlogin
      and not (r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolreplication) and not exists(select from pg_auth_members where member=r.oid))
      and not has_schema_privilege($2,'public','CREATE') and not has_database_privilege($2,current_database(),'CREATE') safe,
      to_regnamespace($3) is not null present,exists(select from pg_namespace n where n.nspname=$3 and n.nspowner=current_user::regrole and obj_description(n.oid,'pg_namespace')=$4) known`,[name,role,schema,marker])).rows[0];
    if(!target?.safe||(target.present&&!target.known)||(remove&&!target.known))throw Error("CATALOG_RUNTIME_TARGET_MISMATCH");
    const published=Object.keys(views).map(v=>schema+"."+v);
    if(remove){await tx.query("drop view "+published.join(",")+" restrict");await tx.query("drop schema "+schema+" restrict");return;}
    await tx.query("create schema if not exists "+schema+"; comment on schema "+schema+" is '"+marker+"'; revoke all on schema "+schema+" from public");
    const hasOrderItemReviewsReply = Boolean((await tx.query<{ ok: boolean }>(
      `select exists(
        select 1 from pg_attribute a
        where a.attrelid = to_regclass('public.order_item_reviews')
          and a.attname = 'merchant_reply' and not a.attisdropped
      ) as ok`,
    )).rows[0]?.ok);
    const productReviewsView = hasOrderItemReviewsReply
      ? `select r.id,r.product_id,r.reviewer_name,r.rating,r.body,r.status,r.published_at,
          case when oir.moderation_status='active' then nullif(btrim(oir.merchant_reply),'') else null end as merchant_reply,
          case when oir.moderation_status='active' and nullif(btrim(oir.merchant_reply),'') is not null then oir.merchant_replied_at else null end as merchant_replied_at
        from public.product_reviews r join ido_public_catalog.products p on p.id=r.product_id
        left join public.order_item_reviews oir on oir.review_id=r.id
        where r.status='active'`
      : `select r.id,r.product_id,r.reviewer_name,r.rating,r.body,r.status,r.published_at,
          null::text as merchant_reply,null::timestamptz as merchant_replied_at
        from public.product_reviews r join ido_public_catalog.products p on p.id=r.product_id
        where r.status='active'`;
    for(const [key,view] of Object.entries(views))await tx.query("create or replace view "+schema+"."+key+" with (security_barrier=true) as "+(key==="product_reviews"?productReviewsView:view));
    await tx.query("revoke all on "+published.join(",")+" from public");
    await tx.query("grant usage on schema "+schema+" to "+role);
    await tx.query("grant select on "+published.join(",")+" to "+role);
  });
}

