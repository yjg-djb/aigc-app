-- One candidate-only image-path compatibility repair for wardrobe-v1.
-- Run with psql --no-psqlrc --single-transaction --set=ON_ERROR_STOP=1 --file=fix-market-assets.sql
-- May follow fix-public-kind.sql inside the SAME psql transaction.
-- Only the five item asset_url columns and the one owned store logo_url can change.
\set ON_ERROR_STOP on
set local lock_timeout='10s';
set local statement_timeout='30s';
do $wardrobe_market_assets$
declare
  targets constant jsonb := '[{"id":"e2f8e15b-d70d-5a49-a47f-69d3122b4544","item_key":"wardrobe-brand","item_type":"brand_intro","store_id":null,"original":"https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/ski-campaign.webp","relative":"/mobile-candidate/static/wardrobe-v1/ski-campaign.webp"},{"id":"3f72264b-f46a-5c8d-8dfc-3e3c925c5e86","item_key":"wardrobe-store","item_type":"store","store_id":"2d8e1cdc-fec7-5e39-9a6e-73d3844a2de4","original":"https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp","relative":"/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp"},{"id":"187cf3a4-5697-5236-b4e7-e03d7d96afa8","item_key":"ski-function","item_type":"topic","store_id":null,"original":"https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/ski-campaign.webp","relative":"/mobile-candidate/static/wardrobe-v1/ski-campaign.webp"},{"id":"51527e6a-5459-5c42-8970-3700044b1726","item_key":"city-commute","item_type":"topic","store_id":null,"original":"https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/architectural-coat-ivory.webp","relative":"/mobile-candidate/static/wardrobe-v1/architectural-coat-ivory.webp"},{"id":"c1904bb1-8245-5699-961c-ef37688c41c9","item_key":"wardrobe-selection","item_type":"section","store_id":null,"original":"https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/longsleeve-lilac.webp","relative":"/mobile-candidate/static/wardrobe-v1/longsleeve-lilac.webp"}]'::jsonb;
  target_version_id constant uuid := '466e0a58-4631-58bd-8c2f-0e99fdfd7e3a';
  target_store_id constant uuid := '2d8e1cdc-fec7-5e39-9a6e-73d3844a2de4';
  matched integer;
  changed_items integer;
  changed_stores integer;
begin
  if current_database()<>'ido_mobile_candidate_34bcd68236c945dcaa6c181b1d505867' then
    raise exception 'WARDROBE_ASSET_DATABASE_MISMATCH';
  end if;
  if (select max(id) from app_schema_migrations) is distinct from '0102_ai_private_storage_identity_candidate' then
    raise exception 'WARDROBE_ASSET_SCHEMA_MISMATCH';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('ido:wardrobe-v1:market-assets:34bcd68236c945dcaa6c181b1d505867',0));
  perform v.id from market_experience_versions v where v.id=target_version_id for share;
  if not exists(select 1 from market_experience_versions v where v.id=target_version_id
      and v.cache_version='61f8ba42-e881-52c1-acc9-e5099da8a79f'::uuid and v.status='published') then
    raise exception 'WARDROBE_ASSET_VERSION_CONFLICT';
  end if;
  perform s.id from stores s where s.id=target_store_id for update;
  if not exists(select 1 from stores s where s.id=target_store_id and s.owner_id='4427c7a8-3594-59c1-8d7b-ee35a64b91c5'::uuid
      and s.logo_url in ('https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp','/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp')) then
    raise exception 'WARDROBE_ASSET_STORE_CONFLICT';
  end if;
  perform i.id from market_experience_items i
    join jsonb_to_recordset(targets) as t(id uuid,item_key text,item_type text,store_id uuid,original text,relative text) on t.id=i.id
    order by i.id for update of i;
  select count(*) into matched from market_experience_items i
    join jsonb_to_recordset(targets) as t(id uuid,item_key text,item_type text,store_id uuid,original text,relative text) on t.id=i.id
    where i.version_id=target_version_id and i.item_key=t.item_key and i.item_type=t.item_type
      and i.store_id is not distinct from t.store_id and i.asset_url in (t.original,t.relative);
  if matched<>5 then
    raise exception 'WARDROBE_ASSET_ITEM_CONFLICT';
  end if;
  update market_experience_items i set asset_url=t.relative
    from jsonb_to_recordset(targets) as t(id uuid,item_key text,item_type text,store_id uuid,original text,relative text)
    where i.id=t.id and i.asset_url=t.original;
  get diagnostics changed_items=row_count;
  update stores s set logo_url='/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp'
    where s.id=target_store_id and s.logo_url='https://staging.fcztcx.com/mobile-candidate/static/wardrobe-v1/creator-zdy-avatar.webp';
  get diagnostics changed_stores=row_count;
  perform set_config('ido.wardrobe_market_fix_items',changed_items::text,true);
  perform set_config('ido.wardrobe_market_fix_stores',changed_stores::text,true);
end
$wardrobe_market_assets$;
select json_build_object('status','wardrobe-market-assets-fixed','executionId','34bcd68236c945dcaa6c181b1d505867',
  'checkedItems',5,'changedItems',current_setting('ido.wardrobe_market_fix_items')::integer,
  'changedStores',current_setting('ido.wardrobe_market_fix_stores')::integer,
  'otherColumnsChanged',false)::text;
