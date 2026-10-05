-- Aggregate hints only, across accounts. No IDs, prompts, prices, media URLs,
-- object keys, personal data, state transitions, or application function calls.
-- Each condition is a hint; this does NOT reproduce purchase authorization,
-- immutable source fingerprint verification, policy checks, or quote validation.
with recent as materialized (
 select id,user_id,generation_id from public.ai_design_confirmations
 order by confirmed_at desc,id desc limit 200
), facts as (
 select c.id,
  (p.account_status='active' and j.status='completed' and r.state='active'
   and r.sha256=s.asset_sha256 and j.storage_path=r.object_key
   and j.image_url='/api/ai/private-results/'||j.id::text||'/content'
   and (r.expires_at>transaction_timestamp() or
     (saved.generation_id is not null and saved.object_key=r.object_key
      and saved.storage_identity=r.storage_identity and saved.sha256=r.sha256))) asset_matches,
  (d.snapshot#>>'{template,productId}' is not null
    and d.snapshot#>>'{template,storeId}' is not null) merchant_reference,
  (product.status='active' and product.customizable and product.brand_rights_current
    and product.ip_rights_current and store.status='active'
    and store.qualification_expires_at>transaction_timestamp()) merchant_basics,
  (not exists(select 1 from public.product_variants v where v.product_id=product.id)
    or exists(select 1 from public.product_variants v where v.product_id=product.id and v.stock>0)) stock_present,
  (jsonb_typeof(product.customization_schema->'commerce_rules')='object') rules_object,
  exists(select 1 from public.addresses a where a.user_id=c.user_id) owner_address
 from recent c
 left join public.ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
 left join public.ai_designer_generations d on d.id=c.generation_id and d.user_id=c.user_id and d.session_id=s.project_id
 left join public.ai_generation_jobs j on j.id=d.id and j.user_id=d.user_id and j.project_id=d.session_id
 left join public.ai_agent_app_tasks task on task.generation_id=j.id and task.user_id=j.user_id
   and task.project_id=d.session_id and task.agent='creative'
 left join public.ai_private_results r on r.generation_id=task.generation_id and r.user_id=task.user_id
 left join saved_work.assets saved on saved.generation_id=r.generation_id and saved.user_id=r.user_id
 left join public.profiles p on p.id=c.user_id
 left join public.products product on product.id::text=d.snapshot#>>'{template,productId}'
   and product.store_id::text=d.snapshot#>>'{template,storeId}'
 left join public.stores store on store.id=product.store_id
)
select jsonb_build_object('readOnly',current_setting('transaction_read_only'),'counts',jsonb_build_object(
 'sampledConfirmations',(select count(*) from recent),
 'matchingPrivateAsset',count(distinct id) filter(where asset_matches),
 'merchantReference',count(distinct id) filter(where merchant_reference),
 'currentMerchantBasics',count(distinct id) filter(where merchant_basics),
 'stockPresent',count(distinct id) filter(where merchant_basics and stock_present),
 'commerceRulesObject',count(distinct id) filter(where merchant_basics and rules_object),
 'ownerHasAddress',count(distinct id) filter(where owner_address))) from facts;
