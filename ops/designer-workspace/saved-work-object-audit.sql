-- Private input for the in-memory OSS audit, NEVER print this result.
with confirmed as materialized (
 select generation_id,user_id,min(confirmed_at) first_confirmed_at,count(*) confirmations
 from public.ai_design_confirmations group by generation_id,user_id
), selected as (
 select c.generation_id,c.user_id,c.first_confirmed_at,c.confirmations,
 r.state,r.object_key,r.storage_identity,r.sha256,r.byte_length,r.content_type,r.expires_at,r.expires_at<=transaction_timestamp() expired,
 x.state cleanup_state,x.updated_at cleanup_updated_at,
 exists(select 1 from public.ai_private_cleanup_sources z
   where z.generation_id=c.generation_id and z.eligible_at<=transaction_timestamp()) cleanup_eligible,
 coalesce(p.account_status='active' and j.status='completed' and a.agent='creative'
   and s.asset_sha256=r.sha256 and j.storage_path=r.object_key
   and j.image_url='/api/ai/private-results/'||j.id::text||'/content',false) binding_valid
 from confirmed c
 left join public.ai_private_results r on r.generation_id=c.generation_id and r.user_id=c.user_id
 left join public.ai_generation_jobs j on j.id=c.generation_id and j.user_id=c.user_id
 left join public.ai_agent_app_tasks a on a.generation_id=c.generation_id and a.user_id=c.user_id
 left join public.ai_confirmed_design_sources s on s.generation_id=c.generation_id and s.user_id=c.user_id
 left join public.profiles p on p.id=c.user_id
 left join public.ai_private_cleanup_jobs x on x.generation_id=c.generation_id
 order by c.generation_id,c.user_id limit 21
)
select jsonb_build_object('transactionReadOnly',current_setting('transaction_read_only'),
 'checkedAt',transaction_timestamp(),'count',(select count(*) from confirmed),
 'rows',coalesce((select jsonb_agg(to_jsonb(s) order by generation_id,user_id) from selected s),'[]'::jsonb)) report;
