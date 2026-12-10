\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT set_config('ido.crowd_role',:'web_role',true),set_config('ido.crowd_db',:'expected_db',true) \gset
SELECT pg_advisory_xact_lock(hashtextextended('ido-crowdfunding-consumer-v1',0));
DO $verify$
DECLARE target name:=current_setting('ido.crowd_role'); target_id oid;
BEGIN
 SELECT oid INTO STRICT target_id FROM pg_roles WHERE rolname=target AND rolcanlogin AND NOT(rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb OR rolreplication);
 IF current_database()<>current_setting('ido.crowd_db') OR EXISTS(SELECT 1 FROM pg_auth_members WHERE member=target_id)
   OR has_schema_privilege(target,'public','CREATE') OR NOT has_function_privilege(target,'ido_consumer_identity.synchronize(uuid,text,text,text,text,text,boolean,boolean)','EXECUTE')
   OR has_any_column_privilege(target,'public.crowdfunding_reservations','SELECT,INSERT,UPDATE')
   OR has_any_column_privilege(target,'public.crowdfunding_campaigns','INSERT,UPDATE')
   OR has_table_privilege(target,'public.crowdfunding_reservations','DELETE,TRUNCATE,TRIGGER') OR has_table_privilege(target,'public.crowdfunding_campaigns','DELETE,TRUNCATE,TRIGGER')
   OR EXISTS(SELECT 1 FROM pg_class WHERE oid IN ('public.crowdfunding_campaigns'::regclass,'public.crowdfunding_reservations'::regclass) AND (NOT relrowsecurity OR relowner=target_id))
 THEN RAISE EXCEPTION 'Crowdfunding requires the isolated ordinary Web login and row security'; END IF;
 IF EXISTS(SELECT 1 FROM pg_namespace n CROSS JOIN LATERAL aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) a WHERE n.nspname='public'
   AND a.privilege_type='CREATE' AND a.grantee<>n.nspowner AND a.grantee<>(SELECT datdba FROM pg_database WHERE datname=current_database())
   AND NOT EXISTS(SELECT 1 FROM pg_roles r WHERE r.oid=a.grantee AND r.rolsuper)) THEN RAISE EXCEPTION 'Protected public search path required'; END IF;
 IF to_regnamespace('ido_crowdfunding_consumer') IS NOT NULL AND NOT EXISTS(SELECT 1 FROM pg_namespace n WHERE n.nspname='ido_crowdfunding_consumer'
    AND n.nspowner=current_user::regrole AND obj_description(n.oid,'pg_namespace')='ido-crowdfunding-consumer-v1:'||target)
 THEN RAISE EXCEPTION 'Unexpected crowdfunding schema owner or role'; END IF;
END $verify$;
CREATE SCHEMA IF NOT EXISTS ido_crowdfunding_consumer;
DO $mark$ BEGIN EXECUTE format('COMMENT ON SCHEMA ido_crowdfunding_consumer IS %L','ido-crowdfunding-consumer-v1:'||current_setting('ido.crowd_role')); END $mark$;
REVOKE ALL ON SCHEMA ido_crowdfunding_consumer FROM PUBLIC;
CREATE OR REPLACE VIEW ido_crowdfunding_consumer.own_reservations WITH(security_barrier=true) AS
 SELECT campaign_id,quantity,selection,updated_at FROM public.crowdfunding_reservations
 WHERE user_id=nullif(current_setting('app.account_id',true),'')::uuid;
-- Archived or closed-store cards are available to their holder's reservation history. The public endpoints separately require is_public.
CREATE OR REPLACE VIEW ido_crowdfunding_consumer.cards WITH(security_barrier=true) AS
 SELECT c.id,c.status,c.starts_at,c.ends_at,
   (c.status IN ('live','succeeded','priced','failed') AND s.status='active' AND s.qualification_expires_at>statement_timestamp()) is_public,
   jsonb_build_object('id',c.id,'status',c.status,'origin',c.origin,'title',c.title,'description',c.description,'category',c.category,
   'cover_url',c.cover_url,'image_urls',c.image_urls,'target_quantity',c.target_quantity,'reserved_quantity',c.reserved_quantity,
   'price_min',c.price_min,'price_max',c.price_max,'currency',c.currency,'duration_days',c.duration_days,'ship_days',c.ship_days,
   'per_user_limit',c.per_user_limit,'options',c.options,'starts_at',c.starts_at,'ends_at',c.ends_at,'pricing_deadline',c.pricing_deadline,
   'final_price',c.final_price,'product_id',c.product_id,'priority_until',c.priority_until,'version',c.version,
   'store',jsonb_build_object('id',s.id,'name',s.name,'logo_url',s.logo_url)) item
 FROM public.crowdfunding_campaigns c JOIN public.stores s ON s.id=c.store_id
 WHERE (c.status IN ('live','succeeded','priced','failed') AND s.status='active' AND s.qualification_expires_at>statement_timestamp())
 OR EXISTS(SELECT 1 FROM public.crowdfunding_reservations r WHERE r.campaign_id=c.id AND r.user_id=nullif(current_setting('app.account_id',true),'')::uuid);
CREATE OR REPLACE FUNCTION ido_crowdfunding_consumer.reserve(target uuid,enabled boolean,amount integer,choice jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $reserve$
DECLARE actor uuid:=nullif(current_setting('app.account_id',true),'')::uuid; card record; previous integer; total integer;
BEGIN
 IF actor IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=actor AND p.account_domain='consumer' AND p.account_status IN ('active','deletion_scheduled')
     AND p.identity_subject=current_setting('app.identity_subject',true) AND p.identity_issuer=current_setting('app.identity_issuer',true))
 THEN RAISE EXCEPTION 'Consumer identity mismatch' USING ERRCODE='P4306'; END IF;
 SELECT c.id,c.status,c.ends_at,c.options,c.per_user_limit,s.owner_id,s.status AS store_status,s.qualification_expires_at INTO card
 FROM public.crowdfunding_campaigns c JOIN public.stores s ON s.id=c.store_id WHERE c.id=target FOR UPDATE OF c;
 IF NOT FOUND OR card.store_status<>'active' OR card.qualification_expires_at IS NULL OR card.qualification_expires_at<=clock_timestamp()
    OR card.status NOT IN ('live','succeeded','priced','failed') THEN RAISE EXCEPTION 'Campaign not public' USING ERRCODE='P4301'; END IF;
 IF card.status<>'live' OR card.ends_at<=clock_timestamp() THEN RAISE EXCEPTION 'Campaign ended' USING ERRCODE='P4302'; END IF;
 IF card.owner_id=actor THEN RAISE EXCEPTION 'Store owns campaign' USING ERRCODE='P4303'; END IF;
 IF enabled IS NULL OR amount IS NULL OR (enabled AND (amount<1 OR amount>least(100,card.per_user_limit))) OR (NOT enabled AND amount<>0)
 THEN RAISE EXCEPTION 'Invalid reservation quantity' USING ERRCODE='P4304'; END IF;
 IF choice IS NULL OR jsonb_typeof(choice)<>'object' OR (NOT enabled AND choice<>'{}'::jsonb) THEN RAISE EXCEPTION 'Unexpected choice' USING ERRCODE='P4305'; END IF;
 IF enabled AND (EXISTS(SELECT 1 FROM jsonb_object_keys(choice) k WHERE NOT EXISTS(SELECT 1 FROM jsonb_array_elements(card.options) o WHERE o->>'name'=k))
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(card.options) o WHERE jsonb_typeof(choice->(o->>'name')) IS DISTINCT FROM 'string'
      OR NOT ((o->'values') ? (choice->>(o->>'name'))))) THEN RAISE EXCEPTION 'Unexpected choice' USING ERRCODE='P4305'; END IF;
 SELECT quantity INTO previous FROM public.crowdfunding_reservations WHERE campaign_id=target AND user_id=actor FOR UPDATE;
 IF enabled THEN
   INSERT INTO public.crowdfunding_reservations(campaign_id,user_id,selection,quantity) VALUES(target,actor,choice,amount)
   ON CONFLICT(campaign_id,user_id) DO UPDATE SET selection=excluded.selection,quantity=excluded.quantity,updated_at=now();
 ELSE
   DELETE FROM public.crowdfunding_reservations WHERE campaign_id=target AND user_id=actor;
 END IF;
 UPDATE public.crowdfunding_campaigns SET reserved_quantity=reserved_quantity+amount-coalesce(previous,0) WHERE id=target RETURNING reserved_quantity INTO total;
 RETURN jsonb_build_object('campaign_id',target,'status','live','reserved_quantity',total,'reservation',
   CASE WHEN enabled THEN jsonb_build_object('quantity',amount,'selection',choice) END);
END $reserve$;
CREATE OR REPLACE FUNCTION ido_crowdfunding_consumer.creator_badge(author uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $creator$
DECLARE rules jsonb; works integer; days integer; window_days integer;
BEGIN
 SELECT settings->'creator' INTO rules FROM public.community_settings WHERE id=1;
 IF NOT FOUND THEN works:=3; days:=7; window_days:=30;
 ELSE
   IF jsonb_typeof(rules->'minPublicWorks') IS DISTINCT FROM 'number' OR jsonb_typeof(rules->'minAccountDays') IS DISTINCT FROM 'number'
      OR jsonb_typeof(rules->'violationLookbackDays') IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Incomplete creator rules'; END IF;
   works:=(rules->>'minPublicWorks')::integer; days:=(rules->>'minAccountDays')::integer; window_days:=(rules->>'violationLookbackDays')::integer;
   IF works NOT BETWEEN 0 AND 100 OR days NOT BETWEEN 0 AND 365 OR window_days NOT BETWEEN 0 AND 365 THEN RAISE EXCEPTION 'Invalid creator rules'; END IF;
 END IF;
 RETURN EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=author AND p.created_at<=statement_timestamp()-make_interval(days=>days))
   AND (SELECT count(*) FROM public.creation_projects c WHERE c.user_id=author AND c.publication_status='published'
        AND c.moderation_status='active' AND c.visibility='public' AND c.published_at IS NOT NULL)>=works
   AND NOT EXISTS(SELECT 1 FROM public.content_moderation_events m
     LEFT JOIN public.creation_projects c ON m.resource_type='creation' AND c.id=m.resource_id
     LEFT JOIN public.content_comments t ON m.resource_type='comment' AND t.id=m.resource_id
     WHERE (c.user_id=author OR t.user_id=author) AND m.to_status='hidden' AND m.created_at>statement_timestamp()-make_interval(days=>window_days));
END $creator$;
-- The release test compares this query to the original public creator projection, including every catalogue eligibility predicate.
CREATE OR REPLACE FUNCTION ido_crowdfunding_consumer.creator_page(author uuid,tab text,cursor_at timestamptz,cursor_id uuid,take integer,sort_mode text,term text,page_offset integer)
RETURNS TABLE(profile jsonb,items jsonb) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $creator_page$
#variable_conflict use_column
BEGIN
 IF author IS NULL OR tab IS NULL OR tab NOT IN ('content','product') OR sort_mode IS NULL OR sort_mode NOT IN ('newest','price_asc','price_desc','popular')
   OR (tab='content' AND (sort_mode<>'newest' OR term IS NOT NULL)) OR char_length(term)>40
   OR take IS NULL OR take NOT BETWEEN 2 AND 51 OR page_offset IS NULL OR page_offset NOT BETWEEN 0 AND 500
   OR (cursor_at IS NULL)<>(cursor_id IS NULL)
 THEN RAISE EXCEPTION 'Invalid creator page bounds'; END IF;
 RETURN QUERY
with all_links as (
  select store.owner_id creator_id,store.id store_id from stores store
  where store.owner_id is not null
  union
  select creation.user_id,product.store_id
  from content_publication_events event
  join creation_projects creation on creation.id=event.creation_id
  join products product on product.id=creation.product_id
  join stores bound_store on bound_store.id=product.store_id
  where (bound_store.owner_id is null or bound_store.owner_id=creation.user_id)
    and event.actor_role='system' and event.actor_id is null and event.action='staging_fixture_import'
    and event.source_event_key='experience-sharing-20260916-v1:'||creation.id::text
    and event.metadata->>'source'='experience-sharing-20260916-v1'
    and event.metadata->>'publisher_profile_id'=creation.user_id::text
    and event.metadata->>'store_id'=product.store_id::text
    and event.metadata->>'product_id'=product.id::text
), all_active_links as (
  select all_links.* from all_links join stores store on store.id=all_links.store_id
  where store.status='active' and store.qualification_expires_at>statement_timestamp()
), active_links as (
  select * from all_active_links where ('creator'::text='creator' and creator_id=$1::uuid) or ('creator'::text='store' and store_id=$1::uuid)
), creators as (
  select id from profiles where 'creator'::text='creator' and id=$1::uuid
  union select creator_id from active_links where 'creator'::text='store'
), entity_stores as (
  select id from stores where 'creator'::text='store' and id=$1::uuid and status='active' and qualification_expires_at>statement_timestamp()
  union select store_id from active_links where 'creator'::text='creator'
), works as (
  select creation.id,creation.public_title,creation.title,creation.public_body,creation.cover_asset_ref,creation.content_kind,creation.published_at
  from creation_projects creation
  where creation.user_id in(select id from creators) and creation.publication_status='published'
    and creation.moderation_status='active' and creation.visibility='public' and creation.published_at is not null
    and ('creator'::text='creator'
      or exists(select 1 from products linked_product where linked_product.id=creation.product_id and linked_product.store_id=$1::uuid)
      -- Unlinked videos belong only to a publisher's one authoritative active store.
      -- A payload store ID or an author shared by several stores cannot assign them.
      or (creation.product_id is null and creation.content_kind='video'
        and exists(select 1 from profiles publisher where publisher.id=creation.user_id and to_jsonb(publisher)->>'account_domain'='store' and publisher.identity_issuer is null and publisher.identity_subject is null)
        and (select count(*) from all_active_links publisher_store where publisher_store.creator_id=creation.user_id)=1
        and exists(select 1 from active_links publisher_store where publisher_store.creator_id=creation.user_id and publisher_store.store_id=$1::uuid)))
), visible_products as (
  select product.id,product.name,product.description,product.cover_url,product.category,product.base_price,product.currency,product.customizable,product.created_at
  from products product join stores store on store.id=product.store_id
  where product.store_id in(select id from entity_stores) and product.status='active'
    and product.brand_rights_current and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>statement_timestamp()

    and exists(
      select 1 from product_categories category
      where category.id=product.category_id and category.status='active' and category.allows_products=true and category.name=product.category
    )
    and (product.brand_id is null or exists(
      select 1 from policy_governance_resources brand
      where brand.id=product.brand_id and brand.resource_type='brand' and brand.status='active'
        and (product.ip_license_id is not null or brand.payload->>'owner_store_id'=product.store_id::text)
    ))
    and (product.ip_license_id is null or exists(
      select 1 from policy_governance_resources license
      where license.id=product.ip_license_id and license.resource_type='ip_license' and license.status='active'
        and license.payload->>'licensee_store_id'=product.store_id::text
        and (license.payload->>'starts_at')::timestamptz<=statement_timestamp()
        and (license.payload->>'expires_at')::timestamptz>statement_timestamp()
        and nullif(license.payload->>'brand_id','')::uuid is not distinct from product.brand_id
        and (jsonb_array_length(coalesce(license.payload->'channels','[]'::jsonb))=0 or coalesce(license.payload->'channels','[]'::jsonb)?'marketplace')
        and (jsonb_array_length(coalesce(license.payload->'category_ids','[]'::jsonb))=0 or product.category_id is not null and coalesce(license.payload->'category_ids','[]'::jsonb)?product.category_id::text)
    ))
    and (
      not exists(select 1 from product_variants v_any where v_any.product_id=product.id)
      or exists(select 1 from product_variants v_active where v_active.product_id=product.id and coalesce(v_active.manufacturing_spec->>'sale_paused','false')<>'true')
    )

), identity as (
  select profile.id,coalesce(nullif(profile.display_name,''),'IDO 创作者') title,coalesce(profile.bio,'') subtitle,profile.avatar_url image_url,'创作者' badge
  from profiles profile where 'creator'::text='creator' and profile.id=$1::uuid
    and (exists(select 1 from works) or exists(select 1 from entity_stores))
  union all
  select store.id,store.name,coalesce(store.description,''),store.logo_url,store.store_type
  from stores store where 'creator'::text='store' and store.id=$1::uuid and store.id in(select id from entity_stores)
), follow_target as (
  select case when count(*)=1 then min(id::text)::uuid else null end id from creators
), results as (
  select work.id,work.published_at at,jsonb_build_object('type','content','id',work.id,
    'title',coalesce(nullif(work.public_title,''),nullif(work.title,''),'未命名作品'),'subtitle',coalesce(work.public_body,''),
    'image_url',work.cover_asset_ref,'badge',work.content_kind,'score',0,'target',jsonb_build_object('type','content','resource_id',work.id)) item,
    null::numeric price,null::bigint popularity
  from works work where $2='content'
  union all
  select product.id,product.created_at,jsonb_build_object('type','product','id',product.id,'title',product.name,
    'subtitle',coalesce(product.description,''),'image_url',product.cover_url,'badge',product.category,'score',0,
    'target',jsonb_build_object('type','product','resource_id',product.id),
    'product',jsonb_build_object('category',product.category,'base_price',product.base_price,'currency',product.currency,'customizable',product.customizable)) item,
    product.base_price,(select count(*) from product_favorites saved where saved.product_id=product.id)
  from visible_products product where $2='product'
    -- In-store search: plain substring, so no LIKE wildcard in the keyword can widen it.
    and ($7::text is null or strpos(lower(product.name||' '||coalesce(product.description,'')),lower($7::text))>0)
), page as (
  select results.*,row_number() over(order by
      case when $6='price_asc' then price end asc nulls last,case when $6='price_desc' then price end desc nulls last,
      case when $6='popular' then popularity end desc nulls last,at desc,id desc) ord
  from results where $3::timestamptz is null or (at,id)<($3::timestamptz,$4::uuid)
  order by ord limit $5 offset $8
)
select jsonb_build_object('type','creator'::text::text,'id',identity.id,'title',identity.title,'subtitle',identity.subtitle,
  'image_url',identity.image_url,'badge',identity.badge,'creator_id',follow_target.id,
  'store_id',(select case when count(*)=1 then min(id::text)::uuid else null end from entity_stores),
  'counts',jsonb_build_object('works',(select count(*) from works),'products',(select count(*) from visible_products),
    'followers',case when follow_target.id is null then null else (select count(*) from content_follows where creator_id=follow_target.id) end),
  'viewer',jsonb_build_object('following',exists(select 1 from content_follows where creator_id=follow_target.id and follower_id=nullif(current_setting('app.account_id',true),'')::uuid::uuid))) profile,
  coalesce((select jsonb_agg(jsonb_build_object('at',page.at::text,'item',page.item) order by page.ord) from page),'[]'::jsonb) items
from identity cross join follow_target;
END $creator_page$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA ido_crowdfunding_consumer FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA ido_crowdfunding_consumer FROM PUBLIC;
GRANT USAGE ON SCHEMA ido_crowdfunding_consumer TO :"web_role";
GRANT SELECT ON ido_crowdfunding_consumer.own_reservations,ido_crowdfunding_consumer.cards TO :"web_role";
GRANT EXECUTE ON FUNCTION ido_crowdfunding_consumer.reserve(uuid,boolean,integer,jsonb),ido_crowdfunding_consumer.creator_badge(uuid),
 ido_crowdfunding_consumer.creator_page(uuid,text,timestamptz,uuid,integer,text,text,integer) TO :"web_role";
COMMIT;
